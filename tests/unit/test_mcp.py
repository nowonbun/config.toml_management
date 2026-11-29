"""MCP server backend CRUD contracts."""

import pathlib
import shutil
import tempfile
import unittest
import uuid

from control_center import core
from control_center import schema as schema_module


class MCPServerTest(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp(prefix='mcp-test-'))
        self.addCleanup(shutil.rmtree, self.root)
        self.path = self.root / 'config.toml'
        self.original = (
            '# preserved\n[mcp_servers."my.server"]\n'
            'transport = "stdio"\ncommand = "node"\nargs = ["server.js"]\n'
            'enabled = true\napi_key = "FAKE-SECRET"\n'
            'unknown = "ghp_FAKESECRET123"\n'
            'unknown_private = "private-value"\n').encode('utf-8')
        self.path.write_bytes(self.original)
        schema = {'type': 'object', 'properties': {'mcp_servers': {
            'type': 'object', 'additionalProperties': {'type': 'object',
                'properties': {'transport': {'type': 'string',
                                             'enum': ['stdio', 'http']},
                               'command': {'type': 'string'},
                               'args': {'type': 'array', 'items':
                                        {'type': 'string'}},
                               'url': {'type': 'string'},
                               'enabled': {'type': 'boolean'},
                               'api_key': {'type': 'string'},
                               'mystery': True}}}}}
        self.service = core.ConfigService(self.root / 'data', schema)
        self.addCleanup(self.service.close)

    def test_mcp_metadata_and_rename_clone_hide_secrets(self):
        opened = self.service.open_config(self.path, 'session')
        self.assertTrue(opened['mcp']['editable'])
        self.assertIn('enabled', [f['pathSegments'][-1]
                                  for f in opened['mcp']['fields']])
        field_by_name = {f['pathSegments'][-1]: f
                         for f in opened['mcp']['fields']}
        self.assertTrue(field_by_name['command']['editable'])
        self.assertFalse(field_by_name['mystery']['editable'])
        preview = self.service.preview(opened['configId'], opened['revision'], [
            {'op': 'rename', 'path': ['mcp_servers', 'my.server'],
             'name': 'renamed'},
            {'op': 'clone', 'path': ['mcp_servers', 'renamed'],
             'name': 'copy'},
        ], 'session')
        self.assertFalse(preview['errors'])
        self.assertNotIn('FAKE-SECRET', str(preview))
        self.assertEqual(preview['maskedDiff'][0]['before'],
                         {'present': True, 'value': 'my.server'})
        self.assertEqual(preview['maskedDiff'][0]['after'],
                         {'present': True, 'value': 'renamed'})
        saved = self.service.save(opened['configId'], preview['previewId'],
                                  opened['revision'], 'save', 'session')
        self.assertEqual(saved, self.service.save(opened['configId'],
            preview['previewId'], opened['revision'], 'save', 'session'))
        servers = self.service.get_config(saved['configId'], 'session')[
            'values']['mcp_servers']
        self.assertIn('renamed', servers)
        self.assertIn('copy', servers)
        self.assertNotIn('api_key', servers['copy'])
        self.assertNotIn('unknown', servers['copy'])
        self.assertNotIn('unknown_private', servers['copy'])
        self.assertEqual(servers['copy']['command'], 'node')
        self.assertEqual(servers['copy']['args'], ['server.js'])
        self.assertIn('api_key', servers['renamed'])
        self.assertIn('ghp_FAKESECRET123', self.path.read_text(encoding='utf-8'))
        backups = self.service.list_backups(saved['configId'], 'session')
        self.assertEqual(len(backups), 1)
        backup = self.service.storage.backup_dir / backups[0]['backupId']
        self.assertEqual(backup.read_bytes(), self.original)
        content = self.path.read_text(encoding='utf-8')
        self.assertIn('# preserved', content)

    def test_mcp_names_must_be_nonempty_unique_and_single_segment(self):
        opened = self.service.open_config(self.path, 'session')
        for name in ('', 'other.server'):
            with self.subTest(name=name):
                if name:
                    result = self.service.preview(opened['configId'],
                        opened['revision'], [{'op': 'clone',
                            'path': ['mcp_servers', 'my.server'],
                            'name': name}], 'session')
                    self.assertFalse(result['errors'])
                else:
                    with self.assertRaises(core.ServiceError):
                        self.service.preview(opened['configId'],
                            opened['revision'], [{'op': 'clone',
                                'path': ['mcp_servers', 'my.server'],
                                'name': name}], 'session')

    def test_duplicate_and_unauthorized_destination_fail_closed(self):
        opened = self.service.open_config(self.path, 'session')
        duplicate = self.service.preview(opened['configId'], opened['revision'],
            [{'op': 'clone', 'path': ['mcp_servers', 'my.server'],
              'name': 'my.server'}], 'session')
        self.assertTrue(duplicate['errors'])

        restricted = core.ConfigService(self.root / 'restricted', {
            'type': 'object', 'properties': {'mcp_servers': {'type': 'object',
                'properties': {'my.server': {'type': 'object', 'properties': {
                    'enabled': {'type': 'boolean'}}}}}}})
        self.addCleanup(restricted.close)
        item = restricted.open_config(self.path, 'restricted-session')
        result = restricted.preview(item['configId'], item['revision'], [
            {'op': 'rename', 'path': ['mcp_servers', 'my.server'],
             'name': 'other'}], 'restricted-session')
        self.assertTrue(result['errors'])

    def test_transport_required_fields_are_checked_only_on_mcp_edits(self):
        opened = self.service.open_config(self.path, 'session')
        invalid_stdio = self.service.preview(opened['configId'],
            opened['revision'], [{'op': 'set',
                'path': ['mcp_servers', 'my.server', 'command'], 'value': ''}],
            'session')
        self.assertTrue(any(e['path'][-1] == 'command'
                            for e in invalid_stdio['errors']))
        invalid_http = self.service.preview(opened['configId'],
            opened['revision'], [
                {'op': 'set', 'path': ['mcp_servers', 'my.server', 'transport'],
                 'value': 'http'},
                {'op': 'set', 'path': ['mcp_servers', 'my.server', 'url'],
                 'value': ''}], 'session')
        self.assertTrue(any(e['path'][-1] == 'url'
                            for e in invalid_http['errors']))
        masked_url = schema_module.masked(
            'https://user:pass@example.test/?token=FAKE-SECRET', None, ['url'])
        self.assertNotIn('FAKE-SECRET', str(masked_url))

    def test_nested_redaction_marker_cannot_be_written(self):
        opened = self.service.open_config(self.path, 'session')
        with self.assertRaises(core.ServiceError) as caught:
            self.service.preview(opened['configId'], opened['revision'], [{
                'op': 'set', 'path': ['mcp_servers', 'my.server', 'args'],
                'value': [{'redacted': True, 'unchanged': True}]}], 'session')
        self.assertEqual(caught.exception.code, 'BAD_REQUEST')
