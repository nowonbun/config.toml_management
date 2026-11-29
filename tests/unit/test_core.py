"""격리 임시 폴더에서 서비스 저장 계약을 검증한다."""

import contextlib
import json
import os
import pathlib
import shutil
import sqlite3
import unittest
import uuid
from unittest import mock

from control_center import core
from control_center import schema as schema_module
from control_center import storage


class ConfigServiceTest(unittest.TestCase):

    def setUp(self):
        self.root = (pathlib.Path(__file__).resolve().parent /
                     ('fixture-' + uuid.uuid4().hex))
        self.root.mkdir()
        self.addCleanup(shutil.rmtree, self.root)
        self.path = self.root / 'config.toml'
        self.original = (
            '# 보존 주석\r\n'
            'model = "old" # inline\r\n'
            'unknown = "untouched"\r\n'
            '[mcp_servers."my.server"]\r\n'
            'enabled = true\r\n'
            'api_key = "FAKE-SECRET"\r\n'
        ).encode('utf-8')
        self.path.write_bytes(self.original)
        self.schema = {
            'type': 'object', 'properties': {
                'model': {'type': 'string'},
                'count': {'type': 'integer', 'minimum': 0},
                'empty': {'type': 'string'},
                'mcp_servers': {'type': 'object', 'additionalProperties': {
                    'type': 'object', 'properties': {
                        'enabled': {'type': 'boolean'},
                        'api_key': {'type': 'string'},
                    },
                }},
            },
        }
        self.service = core.ConfigService(self.root / 'data', self.schema)
        self.addCleanup(lambda: self.service.close())

    def open_config(self):
        return self.service.open_config(self.path, 'session')

    def preview(self, operations):
        opened = self.open_config()
        return opened, self.service.preview(
            opened['configId'], opened['revision'], operations, 'session')

    def save(self, opened, preview, key='save-1'):
        return self.service.save(
            opened['configId'], preview['previewId'], opened['revision'],
            key, 'session')

    def test_open_returns_masked_snapshot_without_writing_original(self):
        result = self.service.open_config(self.path, 'session')
        self.assertIsInstance(result, dict)
        self.assertEqual(result['values']['model'], 'old')
        self.assertNotIn('FAKE-SECRET', str(result))
        self.assertEqual(self.path.read_bytes(), self.original)

    def test_ast_patch_preserves_unknown_comments_crlf_and_literal_dot(self):
        """ST-UI-06-02-N/ST-SAFE-004: AST 재파싱과 원본 백업 검증."""
        operations = [
            {'op': 'set', 'path': ['model'], 'value': ''},
            {'op': 'set', 'path': ['count'], 'value': 0},
            {'op': 'set', 'path': ['empty'], 'value': ''},
            {'op': 'set', 'path': ['mcp_servers', 'my.server', 'enabled'],
             'value': False},
        ]
        opened, preview = self.preview(operations)
        self.assertEqual(self.path.read_bytes(), self.original)
        self.assertNotIn('FAKE-SECRET', str(preview))
        result = self.save(opened, preview)
        content = self.path.read_bytes()
        self.assertIn('# 보존 주석'.encode(), content)
        self.assertIn(b'# inline\r\n', content)
        self.assertIn(b'unknown = "untouched"\r\n', content)
        self.assertIn(b'[mcp_servers."my.server"]', content)
        snapshot = self.service.get_config(result['configId'], 'session')
        self.assertIs(snapshot['values']['mcp_servers']['my.server']['enabled'],
                      False)
        self.assertEqual(snapshot['values']['count'], 0)
        self.assertEqual(snapshot['values']['empty'], '')
        backups = self.service.list_backups(result['configId'], 'session')
        self.assertEqual(len(backups), 1)
        backup = self.service.storage.backup_dir / backups[0]['backupId']
        self.assertEqual(backup.read_bytes(), self.original)

    def test_unset_distinguishes_missing_from_false(self):
        opened, preview = self.preview([
            {'op': 'unset', 'path': ['model']},
            {'op': 'set', 'path': ['mcp_servers', 'my.server', 'enabled'],
             'value': False},
        ])
        self.save(opened, preview)
        result = self.service.get_config(opened['configId'], 'session')
        self.assertNotIn('model', result['values'])
        self.assertIs(result['values']['mcp_servers']['my.server']['enabled'],
                      False)

    def test_revision_conflict_keeps_external_bytes(self):
        """ST-SAFE-006/ST-UI-06-02-F: 외부 수정은 덮어쓰지 않는다."""
        opened, preview = self.preview([
            {'op': 'set', 'path': ['model'], 'value': 'new'}])
        self.path.write_bytes(b'model = "external"\n')
        with self.assertRaises(core.ServiceError) as caught:
            self.save(opened, preview)
        self.assertEqual(caught.exception.code, 'REVISION_CONFLICT')
        self.assertEqual(self.path.read_bytes(), b'model = "external"\n')

    def test_preview_bound_to_session_and_expires_at_ten_minutes(self):
        """ST-SAFE-005: 검토를 다른 세션이나 만료 후에 재사용하지 않음."""
        opened, preview = self.preview([
            {'op': 'set', 'path': ['model'], 'value': 'new'}])
        with self.assertRaises(core.ServiceError):
            self.service.save(opened['configId'], preview['previewId'],
                              opened['revision'], 'key', 'other-session')
        with mock.patch('control_center.core.time.time', return_value=10**12):
            with self.assertRaises(core.ServiceError) as caught:
                self.save(opened, preview)
        self.assertEqual(caught.exception.code, 'PREVIEW_EXPIRED')

    def test_same_idempotency_key_does_not_save_or_backup_twice(self):
        """ST-SAFE-007: 동일 저장 요청 재시도는 부수효과를 반복하지 않음."""
        opened, preview = self.preview([
            {'op': 'set', 'path': ['model'], 'value': 'new'}])
        first = self.save(opened, preview)
        second = self.save(opened, preview)
        self.assertEqual(first, second)
        self.assertEqual(len(self.service.list_backups(
            opened['configId'], 'session')), 1)

    def test_schema_none_is_read_only_and_validation_errors_are_redacted(self):
        service = core.ConfigService(self.root / 'no-schema')
        self.addCleanup(service.close)
        opened = service.open_config(self.path, 'session')
        self.assertEqual(opened['schemaStatus'], 'UNVERIFIED')
        with self.assertRaises(core.ServiceError) as caught:
            service.preview(opened['configId'], opened['revision'],
                            [{'op': 'set', 'path': ['model'], 'value': 'x'}],
                            'session')
        self.assertEqual(caught.exception.code, 'SCHEMA_UNAVAILABLE')
        opened, preview = self.preview([
            {'op': 'set', 'path': ['count'], 'value': 'FAKE-SECRET'}])
        self.assertTrue(preview['errors'])
        self.assertNotIn('FAKE-SECRET', str(preview))
        with self.assertRaises(core.ServiceError):
            self.save(opened, preview)

    def test_unknown_key_edit_is_blocked_but_existing_key_is_preserved(self):
        opened, preview = self.preview([
            {'op': 'set', 'path': ['unknown'], 'value': 'replacement'}])
        self.assertTrue(preview['errors'])
        with self.assertRaises(core.ServiceError):
            self.save(opened, preview)
        self.assertEqual(self.path.read_bytes(), self.original)

    def test_backup_failure_does_not_replace_original(self):
        """ST-SAFE-012: 백업 실패 이후 원본 교체는 실행하지 않음."""
        opened, preview = self.preview([
            {'op': 'set', 'path': ['model'], 'value': 'new'}])
        with mock.patch.object(self.service.storage, 'write_backup',
                               side_effect=OSError('injected')):
            with self.assertRaises(core.ServiceError) as caught:
                self.save(opened, preview)
        self.assertEqual(caught.exception.code, 'BACKUP_FAILED')
        self.assertEqual(self.path.read_bytes(), self.original)

    def test_post_replace_db_failure_returns_history_pending_then_recovers(self):
        """ST-SAFE-014: 교체 후 이력 장애를 경고하고 해시로 복구."""
        opened, preview = self.preview([
            {'op': 'set', 'path': ['model'], 'value': 'new'}])
        with mock.patch.object(self.service.storage, 'finish',
                               side_effect=sqlite3.OperationalError('injected')):
            result = self.save(opened, preview)
        self.assertIn('HISTORY_PENDING', result['warnings'])
        self.assertIn(b'"new"', self.path.read_bytes())
        self.service.close()
        self.service = core.ConfigService(self.root / 'data', self.schema)
        self.assertEqual(self.service.storage.operation_states(), ['COMMITTED'])

    def test_root_union_and_remote_id_cannot_expand_edit_authority(self):
        """ST-SAFE-004: 복합 스키마는 단순 폼으로 권한을 넓히지 않는다."""
        schema = {'allOf': [{'properties': {'model': {'const': 'locked'}}}],
                  'properties': {'model': {'type': 'string'}}}
        self.assertIsNone(schema_module.descriptor_at(schema, ['model']))
        with self.assertRaises(ValueError):
            schema_module.prepare_schema({'$id': 'https://example.invalid/x',
                                          '$ref': '#/missing'})

    def test_known_string_with_secret_canary_is_masked(self):
        """ST-SAFE-009: 알려진 일반 필드의 비밀형 값도 응답에 노출 안 함."""
        self.assertNotIn('FAKE-SECRET', str(schema_module.masked(
            {'model': 'FAKE-SECRET'}, self.schema)))
        self.assertEqual(schema_module.masked(float('nan'), self.schema),
                         {'type': 'float', 'value': 'nan'})

    @unittest.skipUnless(os.name == 'nt', 'Windows DACL 검사')
    def test_windows_backup_directory_acl_is_private(self):
        """ST-SAFE-012: 백업 보호 DACL이 상속 공개 권한을 제거한다."""
        import win32security
        descriptor = win32security.GetFileSecurity(
            str(self.service.storage.backup_dir),
            win32security.DACL_SECURITY_INFORMATION)
        self.assertTrue(descriptor.GetSecurityDescriptorControl()[0] &
                        win32security.SE_DACL_PROTECTED)

    def test_display_path_and_reject_ambiguous_operations(self):
        """ST-SAFE-005: 잘못된 패치 연산은 원본 변경 없이 명시 거부."""
        opened = self.open_config()
        self.assertEqual(opened['displayPath'], str(self.path.resolve()))
        for operation in [
            {'op': 'unset', 'path': ['model'], 'value': 'ignored'},
            {'op': 'set', 'path': ['model'], 'value': 'x', 'extra': True},
            {'op': 'set', 'path': ['count'], 'value': float('nan')},
        ]:
            with self.subTest(operation=operation):
                with self.assertRaises(core.ServiceError):
                    self.service.preview(opened['configId'], opened['revision'],
                                         [operation], 'session')

    def test_retry_lookup_db_failure_is_503(self):
        """ST-SAFE-013: 교체 전 DB 장애는 원본 불변·503."""
        opened, preview = self.preview([
            {'op': 'set', 'path': ['model'], 'value': 'new'}])
        with mock.patch.object(self.service.storage, 'lookup_retry',
                               side_effect=sqlite3.OperationalError('injected')):
            with self.assertRaises(core.ServiceError) as caught:
                self.save(opened, preview)
        self.assertEqual(caught.exception.status, 503)
        self.assertEqual(self.path.read_bytes(), self.original)

    def test_data_directory_forbidden_before_resolution(self):
        """ST-SAFE-003: 금지 경로는 파일시스템 접근 전에 차단."""
        with mock.patch.object(pathlib.Path, 'resolve') as resolve:
            with self.assertRaises(core.ServiceError):
                core.ConfigService('D:/work/security/test')
            resolve.assert_not_called()

    def test_nonempty_data_directory_and_newer_database_are_rejected(self):
        """ST-SAFE-013: 앱 전용 아닌 폴더 권한·미래 DB 버전은 유지."""
        directory = self.root / 'other-files'
        directory.mkdir()
        (directory / 'user.txt').write_text('preserve', encoding='utf-8')
        with self.assertRaises(core.ServiceError):
            core.ConfigService(directory)
        self.assertEqual((directory / 'user.txt').read_text(), 'preserve')
        future = self.root / 'future'
        future.mkdir()
        with contextlib.closing(sqlite3.connect(
                future / 'app.sqlite3')) as database:
            database.execute('PRAGMA user_version=999')
        with self.assertRaises(core.ServiceError):
            core.ConfigService(future)
        with contextlib.closing(sqlite3.connect(
                future / 'app.sqlite3')) as database:
            self.assertEqual(database.execute(
                'PRAGMA user_version').fetchone()[0], 999)

    def test_boolean_schema_is_readable_but_not_editable(self):
        """ST-SAFE-004: 미지원 boolean schema를 조용히 허용하지 않음."""
        schema = {'type': 'object', 'properties': {'model': True}}
        service = core.ConfigService(self.root / 'bool-schema', schema)
        self.addCleanup(service.close)
        opened = service.open_config(self.path, 'session')
        self.assertFalse(opened['descriptors'][0]['editable'])
        self.assertIsNone(schema_module.descriptor_at(schema, ['model']))

    def test_serialized_descriptors_match_frontend_array_contract(self):
        """ST-UI-02: 선택적 메타데이터는 null 대신 생략하고 타입은 배열."""
        schema = {'properties': {
            'plain': {'type': 'string'},
            'array': {'type': 'array', 'items': {'type': 'string'}},
            'map': {'type': 'object', 'additionalProperties': {
                'type': ['string', 'boolean']}},
            'choice': {'type': 'string', 'enum': ['first', 'second']},
            'readonly': True,
        }}
        descriptors = json.loads(json.dumps(schema_module.descriptors(schema)))
        by_name = {item['pathSegments'][0]: item for item in descriptors}
        for item in descriptors:
            self.assertIsInstance(item['description'], str)
            for name in ('enumValues', 'itemTypes', 'additionalPropertyTypes'):
                if name in item:
                    self.assertIsInstance(item[name], list)
        self.assertNotIn('enumValues', by_name['plain'])
        self.assertNotIn('itemTypes', by_name['plain'])
        self.assertNotIn('additionalPropertyTypes', by_name['plain'])
        self.assertEqual(by_name['array']['itemTypes'], ['string'])
        self.assertEqual(by_name['map']['additionalPropertyTypes'],
                         ['string', 'boolean'])
        self.assertEqual(by_name['choice']['enumValues'], ['first', 'second'])

    def test_data_directory_alias_is_rejected_before_permission_change(self):
        """ST-SAFE-003: canonical 경로가 다른 앱 데이터 위치는 차단."""
        requested = self.root / 'alias'
        sibling = self.root / 'outside'
        sibling.mkdir()
        with mock.patch.object(pathlib.Path, 'resolve', return_value=sibling):
            with mock.patch('control_center.storage.protect_path') as protect:
                with self.assertRaises(core.ServiceError):
                    unexpected = core.ConfigService(requested)
                    unexpected.close()
                protect.assert_not_called()

    def test_existing_backup_or_db_junction_is_rejected_without_following(self):
        """ST-SAFE-003: 앱 내부 기존 junction도 외부 ACL·쓰기로 연결 안 함."""
        for child in ('backups', 'app.sqlite3', 'app.sqlite3-wal',
                      'app.sqlite3-shm'):
            with self.subTest(child=child):
                directory = self.root / ('linked-' + child.replace('.', '-'))
                directory.mkdir()
                target = directory / child
                if child == 'backups':
                    target.mkdir()
                else:
                    target.touch()
                original_is_junction = pathlib.Path.is_junction

                def is_junction(path):
                    if path == target:
                        return True
                    return original_is_junction(path)

                with mock.patch.object(pathlib.Path, 'is_junction',
                                       is_junction):
                    with mock.patch('control_center.storage.protect_path') as p:
                        with self.assertRaises(core.ServiceError):
                            unexpected = core.ConfigService(directory)
                            unexpected.close()
                        p.assert_not_called()

    def test_atomic_permissions_applied_before_any_secret_bytes(self):
        """ST-SAFE-012: 빈 임시 파일에 먼저 권한을 복사한다(회귀 검사)."""
        original_copy = storage.copy_permissions

        def copy_and_check(source, target):
            self.assertEqual(target.read_bytes(), b'')
            return original_copy(source, target)

        with mock.patch('control_center.storage.copy_permissions',
                        side_effect=copy_and_check) as copy:
            storage.atomic_replace(self.path, b'model = "new"\n',
                                   storage.digest(self.original))
        copy.assert_called_once()

    def test_pre_replace_db_and_replace_failures_leave_original(self):
        """ST-SAFE-013: PREPARED/replace 장애에서 원본은 유지된다."""
        opened, preview = self.preview([
            {'op': 'set', 'path': ['model'], 'value': 'new'}])
        with mock.patch.object(self.service.storage, 'prepare',
                               side_effect=sqlite3.OperationalError('injected')):
            with self.assertRaises(core.ServiceError) as caught:
                self.save(opened, preview)
        self.assertEqual(caught.exception.status, 503)
        self.assertEqual(self.path.read_bytes(), self.original)
        with mock.patch('control_center.storage.os.replace',
                        side_effect=OSError('injected')):
            with self.assertRaises(core.ServiceError) as caught:
                self.save(opened, preview, 'second-key')
        self.assertEqual(caught.exception.code, 'WRITE_FAILED')
        self.assertEqual(self.path.read_bytes(), self.original)

    def test_recovery_aborted_or_needs_review_never_overwrites_file(self):
        """ST-SAFE-014: before/after 어느 쪽도 아닌 원본은 수동 검토."""
        opened = self.open_config()
        for state, content, key in [
            ('ABORTED', self.original, 'aborted'),
            ('NEEDS_REVIEW', b'model = "external"\n', 'uncertain'),
        ]:
            self.service.storage.prepare(opened['configId'],
                                         storage.digest(self.original),
                                         storage.digest(b'never written'), key)
            self.path.write_bytes(content)
            self.service._recover()
            self.assertEqual(self.path.read_bytes(), content)
            self.assertEqual(self.service.storage.operation_states()[-1], state)


if __name__ == '__main__':
    unittest.main()
