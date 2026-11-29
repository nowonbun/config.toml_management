import pathlib
import tempfile
import unittest

from fastapi import testclient

from control_center import api
from control_center import core


_ORIGIN = 'http://127.0.0.1:8123'
_PREFIX = '/api/v1'


class FixedPicker:

    def __init__(self, path):
        self.path = path

    def choose_file(self):
        return self.path


class InternalApiTest(unittest.TestCase):

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=pathlib.Path(__file__).parent)
        self.addCleanup(self.temp.cleanup)
        self.directory = pathlib.Path(self.temp.name)
        self.path = self.directory / 'config.toml'
        self.path.write_text('model = "before"\n', encoding='utf-8')
        self.service = core.ConfigService(self.directory / 'data', schema={
            'type': 'object', 'properties': {'model': {'type': 'string'}},
        })
        self.addCleanup(self.service.close)
        self.picker = FixedPicker(self.path)
        self.app = api.create_app(self.service, _ORIGIN, self.picker)
        self.client = testclient.TestClient(self.app, base_url=_ORIGIN)
        self.addCleanup(self.client.close)

    def bootstrap(self):
        token = self.app.state.security.bootstrap_token
        response = self.client.post(
            _PREFIX + '/session/bootstrap', json={'token': token},
            headers={'Origin': _ORIGIN},
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.csrf = response.json()['data']['csrfToken']
        return token, response

    def mutate(self, method, route, body):
        return self.client.request(
            method, _PREFIX + route, json=body,
            headers={'Origin': _ORIGIN, 'X-CSRF-Token': self.csrf},
        )

    def open_config(self):
        self.bootstrap()
        selected = self.mutate('POST', '/dialogs/open', {})
        self.assertEqual(selected.status_code, 200, selected.text)
        selection_id = selected.json()['data']['selectionId']
        opened = self.mutate('POST', '/configs/open',
                             {'selectionId': selection_id})
        self.assertEqual(opened.status_code, 200, opened.text)
        return opened.json()['data']

    def test_bootstrap_cookie_reuse_and_security_headers(self):
        token, response = self.bootstrap()
        cookie = response.headers['set-cookie']
        self.assertIn('HttpOnly', cookie)
        self.assertIn('SameSite=strict', cookie)
        self.assertEqual(response.headers['cache-control'], 'no-store')
        self.assertIn("default-src 'self'", response.headers[
            'content-security-policy'])
        reused = self.client.post(
            _PREFIX + '/session/bootstrap', json={'token': token},
            headers={'Origin': _ORIGIN},
        )
        self.assertEqual(reused.status_code, 403)

    def test_session_resume_returns_csrf_without_reusing_bootstrap(self):
        self.bootstrap()
        resumed = self.client.get(_PREFIX + '/session')
        self.assertEqual(resumed.status_code, 200, resumed.text)
        self.assertEqual(resumed.json()['data'],
                         {'active': True, 'csrfToken': self.csrf})
        self.assertEqual(resumed.headers['cache-control'], 'no-store')

    def test_unauthenticated_bad_host_origin_and_csrf_denied(self):
        self.assertEqual(self.client.get(_PREFIX + '/environment').status_code,
                         401)
        self.assertEqual(self.client.get('/', headers={
            'Host': 'evil.test'}).status_code, 403)
        self.bootstrap()
        for headers in ({'Origin': 'https://evil.test'},
                        {'Origin': _ORIGIN},
                        {'Origin': _ORIGIN, 'X-CSRF-Token': 'wrong'}):
            response = self.client.post(_PREFIX + '/dialogs/open',
                                        json={}, headers=headers)
            self.assertEqual(response.status_code, 403, response.text)
            self.assertIn('requestId', response.json())

    def test_dialog_cancel_and_arbitrary_path_rejected(self):
        self.bootstrap()
        self.picker.path = None
        response = self.mutate('POST', '/dialogs/open', {})
        self.assertEqual(response.json()['data'], {'status': 'cancelled'})
        response = self.mutate('POST', '/configs/open',
                               {'path': str(self.path)})
        self.assertEqual(response.status_code, 422)
        self.assertNotIn(str(self.path), response.text)

    def test_selection_is_one_time_and_foreign_cookie_denied(self):
        self.bootstrap()
        selected = self.mutate('POST', '/dialogs/open', {}).json()['data']
        body = {'selectionId': selected['selectionId']}
        first = self.mutate('POST', '/configs/open', body)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(self.mutate('POST', '/configs/open', body).status_code,
                         403)
        self.client.cookies.clear()
        response = self.mutate('POST', '/configs/open', body)
        self.assertEqual(response.status_code, 401)

    def test_preview_save_backup_idempotency_and_external_conflict(self):
        opened = self.open_config()
        config_id = opened['configId']
        route = '/configs/' + config_id
        before = self.path.read_bytes()
        preview = self.mutate('POST', route + '/preview', {
            'baseRevision': opened['revision'],
            'operations': [{'op': 'set', 'path': ['model'], 'value': 'after'}],
        })
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual(self.path.read_bytes(), before)
        reviewed = preview.json()['data']
        save_body = {'previewId': reviewed['previewId'],
                     'baseRevision': opened['revision'],
                     'idempotencyKey': 'save-once'}
        saved = self.mutate('PATCH', route, save_body)
        self.assertEqual(saved.status_code, 200, saved.text)
        repeated = self.mutate('PATCH', route, save_body)
        self.assertEqual(repeated.json()['data'], saved.json()['data'])
        backups = self.client.get(_PREFIX + route + '/backups')
        self.assertEqual(len(backups.json()['data']['items']), 1)
        self.assertIn(b'after', self.path.read_bytes())
        revision = saved.json()['data']['revision']
        next_preview = self.mutate('POST', route + '/preview', {
            'baseRevision': revision,
            'operations': [{'op': 'set', 'path': ['model'], 'value': 'third'}],
        }).json()['data']
        self.path.write_text('model = "external"\n', encoding='utf-8')
        conflict = self.mutate('PATCH', route, {
            'previewId': next_preview['previewId'],
            'baseRevision': revision, 'idempotencyKey': 'conflict',
        })
        self.assertEqual(conflict.status_code, 409, conflict.text)
        self.assertEqual(conflict.json()['error']['code'], 'REVISION_CONFLICT')
        self.assertEqual(self.path.read_text(encoding='utf-8'),
                         'model = "external"\n')

    def test_body_limit_and_validation_do_not_echo_secret(self):
        self.bootstrap()
        response = self.mutate('POST', '/configs/open', {
            'selectionId': 'x' * (1024 * 1024 + 1),
        })
        self.assertEqual(response.status_code, 413)
        response = self.mutate('POST', '/configs/open', {
            'selectionId': 'missing', 'api_key': 'secret-canary',
        })
        self.assertEqual(response.status_code, 422)
        self.assertNotIn('secret-canary', response.text)

    def test_real_file_open_preserves_source_and_masks_secrets(self):
        self.path.write_text('model = "before"\napi_key = "canary-secret"\n',
                             encoding='utf-8')
        before = self.path.read_bytes()
        opened = self.open_config()
        self.assertEqual(opened['values']['model'], 'before')
        self.assertNotIn('canary-secret', str(opened))
        self.assertEqual(self.path.read_bytes(), before)
        fetched = self.client.get(_PREFIX + '/configs/' + opened['configId'])
        self.assertEqual(fetched.status_code, 200)
        self.assertEqual(fetched.json()['data']['revision'], opened['revision'])

    def test_current_descriptor_json_matches_frontend_metadata_contract(self):
        # 실제 schema 서비스 출력을 소비한다. 저장된 fixture만으로 판단하지 않는다.
        schema = {
            'type': 'object',
            'properties': {
                'plain': {'type': 'string'},
                'choice': {'type': 'string', 'enum': ['a', 'b']},
                'items': {'type': 'array', 'items': {'type': 'string'}},
                'unionItems': {'type': 'array', 'items': {
                    'type': ['integer', 'string']}},
                'mapping': {'type': 'object', 'additionalProperties': {
                    'type': 'boolean'}},
                'booleanSchema': True,
            },
        }
        service = core.ConfigService(self.directory / 'metadata-data',
                                     schema=schema)
        self.addCleanup(service.close)
        app = api.create_app(service, _ORIGIN, self.picker)
        client = testclient.TestClient(app, base_url=_ORIGIN)
        self.addCleanup(client.close)
        session = client.post(_PREFIX + '/session/bootstrap', json={
            'token': app.state.security.bootstrap_token},
            headers={'Origin': _ORIGIN}).json()['data']
        headers = {'Origin': _ORIGIN, 'X-CSRF-Token': session['csrfToken']}
        selected = client.post(_PREFIX + '/dialogs/open', json={},
                               headers=headers).json()['data']
        opened = client.post(_PREFIX + '/configs/open', json={
            'selectionId': selected['selectionId']}, headers=headers)
        self.assertEqual(opened.status_code, 200, opened.text)
        descriptors = opened.json()['data']['descriptors']
        self.assertEqual(len(descriptors), 6)
        for descriptor in descriptors:
            with self.subTest(path=descriptor['pathSegments']):
                self.assertIsInstance(descriptor.get('description'), str)
                self.assertIsInstance(descriptor['types'], list)
                for optional in ('enumValues', 'itemTypes',
                                 'additionalPropertyTypes'):
                    if optional in descriptor:
                        self.assertIsInstance(descriptor[optional], list)
                for types in ('types', 'itemTypes', 'additionalPropertyTypes'):
                    if types in descriptor:
                        self.assertTrue(all(isinstance(item, str)
                                            for item in descriptor[types]))
        by_name = {item['pathSegments'][0]: item for item in descriptors}
        for optional in ('enumValues', 'itemTypes', 'additionalPropertyTypes'):
            self.assertNotIn(optional, by_name['plain'])
        self.assertEqual(by_name['choice']['enumValues'], ['a', 'b'])
        self.assertEqual(by_name['items']['itemTypes'], ['string'])
        self.assertEqual(by_name['unionItems']['itemTypes'], ['integer', 'string'])
        self.assertEqual(by_name['mapping']['additionalPropertyTypes'],
                         ['boolean'])

    def test_unimplemented_actions_fail_closed(self):
        self.bootstrap()
        response = self.mutate('POST', '/configs/create', {})
        self.assertEqual(response.status_code, 501)
        self.assertEqual(response.json()['error']['code'], 'NOT_IMPLEMENTED')
