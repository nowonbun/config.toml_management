"""MCP CRUD through the authenticated config API boundary."""

import pathlib
import tempfile
import unittest

from fastapi import testclient
import tomlkit

from control_center import api, core


_ORIGIN = 'http://127.0.0.1:8123'
_PREFIX = '/api/v1'


class MCPApiIntegrationTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=pathlib.Path(__file__).parent)
        self.addCleanup(self.temp.cleanup)
        self.directory = pathlib.Path(self.temp.name)
        self.path = self.directory / 'config.toml'
        self.original = (
            '# preserve comment\n'
            '[mcp_servers."my.server"]\n'
            'command = "node"\nargs = ["server.js"]\nenabled = true\n'
            'api_key = "FAKE-SECRET-CANARY"\n'
            '[mcp_servers."my.server".env_vars]\nFOO = "bar"\n'
            'unrelated = "untouched"\n').encode('utf-8')
        self.path.write_bytes(self.original)
        self.schema = {'type': 'object', 'properties': {'mcp_servers': {
            'type': 'object', 'additionalProperties': {'type': 'object',
                'properties': {'command': {'type': 'string'},
                    'args': {'type': 'array', 'items': {'type': 'string'}},
                    'enabled': {'type': 'boolean'},
                    'api_key': {'type': 'string'},
                    'env_vars': {'type': 'object',
                        'additionalProperties': {'type': 'string'}}}}}}}
        self.service = core.ConfigService(self.directory / 'data', self.schema)
        self.addCleanup(self.service.close)
        self.app = api.create_app(self.service, _ORIGIN, _Picker(self.path))
        self.client = testclient.TestClient(self.app, base_url=_ORIGIN)
        self.addCleanup(self.client.close)
        token = self.app.state.security.bootstrap_token
        response = self.client.post(_PREFIX + '/session/bootstrap',
            json={'token': token}, headers={'Origin': _ORIGIN})
        self.assertEqual(response.status_code, 200, response.text)
        self.csrf = response.json()['data']['csrfToken']
        self.headers = {'Origin': _ORIGIN, 'X-CSRF-Token': self.csrf}
        selected = self.client.post(_PREFIX + '/dialogs/open', json={},
                                    headers=self.headers)
        self.assertEqual(selected.status_code, 200, selected.text)
        opened = self.client.post(_PREFIX + '/configs/open', json={
            'selectionId': selected.json()['data']['selectionId']},
            headers=self.headers)
        self.assertEqual(opened.status_code, 200, opened.text)
        self.opened = opened.json()['data']
        self.route = _PREFIX + '/configs/' + self.opened['configId']

    def test_mcp_snapshot_preview_patch_save_reopen_and_backup(self):
        self.assertTrue(self.opened['mcp']['editable'])
        self.assertIn('command', [field['pathSegments'][-1]
                                  for field in self.opened['mcp']['fields']])
        self.assertNotIn('FAKE-SECRET-CANARY', str(self.opened))
        preview_response = self.client.post(self.route + '/preview', json={
            'baseRevision': self.opened['revision'],
            'operations': [
                {'op': 'rename', 'path': ['mcp_servers', 'my.server'],
                 'name': 'renamed.server'},
                {'op': 'clone', 'path': ['mcp_servers', 'renamed.server'],
                 'name': 'copy'},
                {'op': 'set', 'path': ['mcp_servers', 'renamed.server',
                                       'enabled'], 'value': False},
                {'op': 'set', 'path': ['mcp_servers', 'renamed.server',
                                       'env_vars', 'BAR'], 'value': 'new'},
                {'op': 'unset', 'path': ['mcp_servers', 'renamed.server',
                                         'env_vars', 'FOO']},
            ],
        }, headers=self.headers)
        self.assertEqual(preview_response.status_code, 200,
                         preview_response.text)
        preview = preview_response.json()['data']
        self.assertFalse(preview['errors'])
        self.assertNotIn('FAKE-SECRET-CANARY', str(preview))
        rename_diff = next(item for item in preview['maskedDiff']
                           if item['op'] == 'rename')
        self.assertEqual(rename_diff['before'],
                         {'present': True, 'value': 'my.server'})
        self.assertEqual(rename_diff['after'],
                         {'present': True, 'value': 'renamed.server'})
        self.assertEqual(self.path.read_bytes(), self.original)
        body = {'previewId': preview['previewId'],
                'baseRevision': self.opened['revision'],
                'idempotencyKey': 'mcp-save-once'}
        saved = self.client.patch(self.route, json=body, headers=self.headers)
        self.assertEqual(saved.status_code, 200, saved.text)
        repeated = self.client.patch(self.route, json=body, headers=self.headers)
        self.assertEqual(repeated.json()['data'], saved.json()['data'])
        content = self.path.read_text(encoding='utf-8')
        self.assertIn('# preserve comment', content)
        self.assertIn('unrelated = "untouched"', content)
        self.assertIn('FAKE-SECRET-CANARY', content)
        self.assertNotIn('FAKE-SECRET-CANARY', saved.text)
        fetched = self.client.get(self.route)
        self.assertEqual(fetched.status_code, 200, fetched.text)
        servers = fetched.json()['data']['values']['mcp_servers']
        self.assertFalse(servers['renamed.server']['enabled'])
        parsed = tomlkit.parse(content).unwrap()
        env_vars = parsed['mcp_servers']['renamed.server']['env_vars']
        self.assertEqual(env_vars['BAR'], 'new')
        self.assertNotIn('FOO', env_vars)
        self.assertNotIn('api_key', servers['copy'])
        self.assertNotIn('env_vars', servers['copy'])
        backups = self.client.get(self.route + '/backups')
        self.assertEqual(backups.status_code, 200, backups.text)
        entries = backups.json()['data']['items']
        self.assertEqual(len(entries), 1)
        backup_path = self.service.storage.backup_dir / entries[0]['backupId']
        self.assertEqual(backup_path.read_bytes(), self.original)


class _Picker:
    def __init__(self, path):
        self.path = path

    def choose_file(self):
        return self.path
