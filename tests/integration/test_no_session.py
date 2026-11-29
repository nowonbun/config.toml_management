"""브라우저 세션 교환 없이 로컬 API를 사용하는 계약."""

import pathlib
import tempfile
import unittest

from fastapi import testclient

from control_center import api
from control_center import core


_ORIGIN = 'http://127.0.0.1:8123'


class NoSessionTest(unittest.TestCase):

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=pathlib.Path(__file__).parent)
        self.addCleanup(self.temp.cleanup)
        directory = pathlib.Path(self.temp.name)
        self.config = directory / 'config.toml'
        self.config.write_text('model = "before"\n', encoding='utf-8')
        self.service = core.ConfigService(directory / 'data')
        self.addCleanup(self.service.close)
        self.app = api.create_app(self.service, _ORIGIN,
                                  picker=_FixedPicker(self.config))
        self.client = testclient.TestClient(self.app, base_url=_ORIGIN)
        self.addCleanup(self.client.close)

    def test_environment_and_writes_work_without_session_exchange(self):
        environment = self.client.get('/api/v1/environment')
        self.assertEqual(environment.status_code, 200, environment.text)
        self.assertNotIn('set-cookie', environment.headers)

        selected = self.client.post('/api/v1/dialogs/open', json={}, headers={
            'Origin': _ORIGIN,
        })
        self.assertEqual(selected.status_code, 200, selected.text)
        opened = self.client.post('/api/v1/configs/open', json={
            'selectionId': selected.json()['data']['selectionId'],
        }, headers={'Origin': _ORIGIN, 'Cookie': 'cc_session=forged'})
        self.assertEqual(opened.status_code, 200, opened.text)
        self.assertNotIn('set-cookie', opened.headers)

    def test_origin_still_protects_writes_and_foreign_reads(self):
        missing_origin = self.client.post('/api/v1/dialogs/open', json={})
        self.assertEqual(missing_origin.status_code, 403)
        foreign_origin = self.client.get('/api/v1/environment', headers={
            'Origin': 'https://example.invalid',
        })
        self.assertEqual(foreign_origin.status_code, 403)

    def test_native_selection_is_bound_to_its_app_instance(self):
        selected = self.client.post('/api/v1/dialogs/open', json={}, headers={
            'Origin': _ORIGIN,
        }).json()['data']
        other_service = core.ConfigService(
            pathlib.Path(self.temp.name) / 'other-data')
        self.addCleanup(other_service.close)
        other_app = api.create_app(
            other_service, _ORIGIN, picker=_FixedPicker(self.config))
        other_client = testclient.TestClient(other_app, base_url=_ORIGIN)
        self.addCleanup(other_client.close)
        self.assertNotEqual(self.app.state.security.context_id,
                            other_app.state.security.context_id)
        response = other_client.post('/api/v1/configs/open', json={
            'selectionId': selected['selectionId'],
        }, headers={'Origin': _ORIGIN})
        self.assertEqual(response.status_code, 403)

    def test_session_routes_are_not_compatibility_endpoints(self):
        for method, path in (
                ('get', '/api/v1/session'),
                ('post', '/api/v1/session/bootstrap'),
                ('post', '/api/v1/session/shutdown')):
            response = self.client.request(
                method.upper(), path, json={} if method == 'post' else None,
                headers={'Origin': _ORIGIN})
            self.assertEqual(response.status_code, 404, response.text)


class _FixedPicker:

    def __init__(self, path):
        self.path = path

    def choose_file(self):
        return self.path
