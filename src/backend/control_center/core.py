"""세션에 묶인 설정 편집 서비스."""

from __future__ import annotations

import copy
import hashlib
import json
import os
import pathlib
import sqlite3
import threading
import time
import uuid
from typing import Any
from urllib.parse import urlsplit

import filelock
import tomlkit

from control_center import schema as schema_module
from control_center import storage


class ServiceError(Exception):
    """비밀값을 포함하지 않는 서비스 오류."""

    def __init__(self, code: str, status: int, message: str,
                 field_errors: list[dict[str, Any]] | None = None):
        super().__init__(message)
        self.code = code
        self.status = status
        self.message = message
        self.field_errors = field_errors or []


class ConfigService:
    """신뢰된 네이티브 선택 결과만 등록하는 서비스."""

    def __init__(self, data_dir: str | pathlib.Path,
                 schema: dict[str, Any] | None = None):
        self.data_dir = pathlib.Path(os.path.abspath(data_dir))
        _deny_forbidden(self.data_dir)
        self.schema = schema_module.prepare_schema(schema)
        self._lock = threading.RLock()
        self._configs: dict[tuple[str, str], pathlib.Path] = {}
        self._previews: dict[str, dict[str, Any]] = {}
        self._results: dict[str, dict[str, Any]] = {}
        try:
            self.storage = storage.Storage(self.data_dir)
            self._recover()
        except sqlite3.Error:
            raise ServiceError('DB_UNAVAILABLE', 503,
                               '앱 데이터베이스를 열 수 없습니다.') from None

    def open_config(self, trusted_path: str | pathlib.Path,
                    session_id: str) -> dict[str, Any]:
        """네이티브 선택 결과를 세션에 등록한다.

        Args:
            trusted_path: 브라우저 입력이 아닌 네이티브 picker 결과.
            session_id: 인증 계층에서 검증한 현재 세션 ID.
        """
        if not session_id:
            raise ServiceError('SESSION_DENIED', 403, '세션이 필요합니다.')
        with self._lock:
            path = _canonical(trusted_path)
            _read(path)
            try:
                config_id = self.storage.register(path)
            except sqlite3.Error:
                raise ServiceError('DB_UNAVAILABLE', 503,
                                   '파일 등록에 실패했습니다.') from None
            self._configs[(session_id, config_id)] = path
            return self.get_config(config_id, session_id)

    def _path(self, config_id: str, session_id: str) -> pathlib.Path:
        path = self._configs.get((session_id, config_id))
        if path is None:
            raise ServiceError('PATH_DENIED', 403,
                               '선택된 파일 접근 권한이 없습니다.')
        if _canonical(path) != path:
            raise ServiceError('PATH_DENIED', 403, '파일 경로가 변경되었습니다.')
        return path

    def get_config(self, config_id: str, session_id: str) -> dict[str, Any]:
        """원본을 재읽고 마스킹된 스냅샷을 반환한다."""
        with self._lock:
            content, document = _read(self._path(config_id, session_id))
            values = document.unwrap()
            errors = (schema_module.validate(self.schema, values)
                      if self.schema is not None else [])
            return {
                'configId': config_id, 'revision': storage.digest(content),
                'displayPath': str(self._path(config_id, session_id)),
                'values': schema_module.masked(values, self.schema),
                'schemaStatus': 'LOCAL_SCHEMA' if self.schema is not None
                else 'UNVERIFIED',
                'descriptors': schema_module.descriptors(self.schema),
                'mcp': schema_module.mcp_metadata(
                    self.schema, list(values.get('mcp_servers', {}))),
                'validation': {'errors': errors, 'warnings':
                               ['OFFICIAL_SCHEMA_COVERAGE_UNVERIFIED']},
            }

    def preview(self, config_id: str, revision: str,
                operations: list[dict[str, Any]], session_id: str
                ) -> dict[str, Any]:
        """초안을 검증하고 10분 세션 바인딩 preview를 발급한다."""
        with self._lock:
            if self.schema is None:
                raise ServiceError('SCHEMA_UNAVAILABLE', 422,
                                   '검증된 로컬 스키마가 없어 읽기 전용입니다.')
            path = self._path(config_id, session_id)
            content, original = _read(path)
            _check_revision(content, revision)
            if not isinstance(operations, list) or len(operations) > 1000:
                raise ServiceError('BAD_REQUEST', 400, '패치 형식이 잘못되었습니다.')
            try:
                encoded_patch = json.dumps(
                    operations, sort_keys=True, ensure_ascii=False,
                    allow_nan=False).encode('utf-8')
            except (ValueError, TypeError, RecursionError):
                raise ServiceError('BAD_REQUEST', 400,
                                   'JSON 패치 값이 잘못되었습니다.') from None
            document = copy.deepcopy(original)
            errors = []
            changes = []
            for operation in operations:
                _check_operation(operation)
                key_path = operation['path']
                if operation['op'] in ('rename', 'clone'):
                    if schema_module.descriptor_at(
                            self.schema, key_path) is None or \
                            schema_module.descriptor_at(self.schema,
                                ['mcp_servers', operation['name']]) is None:
                        errors.append({'path': key_path,
                                       'message': '편집 스키마가 없는 MCP 서버입니다.'})
                        continue
                    try:
                        _apply_mcp_structure(document, operation, self.schema)
                    except (KeyError, TypeError, ValueError):
                        errors.append({'path': key_path,
                                       'message': 'MCP 서버 이름 또는 대상이 잘못되었습니다.'})
                        continue
                    changes.append({'op': operation['op'], 'path': key_path,
                                    'name': operation['name'],
                                    'before': {'present': True,
                                               'value': key_path[1]},
                                    'after': {'present': True,
                                              'value': operation['name']}})
                    continue
                if schema_module.descriptor_at(self.schema, key_path) is None:
                    errors.append({'path': key_path,
                                   'message': '편집 스키마가 없는 키입니다.'})
                    continue
                try:
                    _apply(document, operation)
                except (KeyError, TypeError, ValueError):
                    errors.append({'path': key_path,
                                   'message': 'TOML에 표현할 수 없는 변경입니다.'})
                    continue
                changes.append({'op': operation['op'], 'path': key_path,
                                'before': _masked_at(original, key_path,
                                                     self.schema),
                                'after': _masked_at(document, key_path,
                                                    self.schema)})
            try:
                # TOMLKit 직렬화 결과까지 다시 파싱하여 유효성을 확인한다.
                serialized = tomlkit.dumps(document)
                if b'\r\n' in content:
                    serialized = serialized.replace('\r\n', '\n')
                    serialized = serialized.replace('\n', '\r\n')
                after = serialized.encode('utf-8')
                parsed = tomlkit.parse(serialized).unwrap()
                errors.extend(schema_module.validate(self.schema, parsed))
                if any(operation['path'][0] == 'mcp_servers'
                       for operation in operations):
                    errors.extend(_validate_touched_mcp(
                        self.schema, parsed, operations))
            except (ValueError, TypeError):
                after = content
                errors.append({'path': [], 'message': 'TOML 검증 실패'})
            preview_id = str(uuid.uuid4())
            patch_hash = storage.digest(encoded_patch)
            result = {
                'previewId': preview_id, 'baseRevision': revision,
                'patchHash': patch_hash, 'expiresAt': time.time() + 600,
                'maskedDiff': changes, 'errors': errors,
                'warnings': ['OFFICIAL_SCHEMA_COVERAGE_UNVERIFIED'],
            }
            # 같은 파일의 새 draft는 이전 review 권한을 폐기한다.
            for key, item in list(self._previews.items()):
                if item['session'] == session_id and item['config'] == config_id:
                    del self._previews[key]
            self._previews[preview_id] = {
                'session': session_id, 'config': config_id,
                'revision': revision, 'content': after,
                'result': copy.deepcopy(result),
            }
            return result

    def save(self, config_id: str, preview_id: str, revision: str,
             idempotency_key: str, session_id: str) -> dict[str, Any]:
        """검토된 초안을 백업 및 저널과 함께 한 번만 저장한다."""
        if not isinstance(idempotency_key, str) or not idempotency_key.strip():
            raise ServiceError('BAD_REQUEST', 400, '멱등 키가 필요합니다.')
        with self._lock:
            path = self._path(config_id, session_id)
            retry_hash = hashlib.sha256(json.dumps(
                [session_id, config_id, idempotency_key]).encode()).hexdigest()
            request_hash = storage.digest(json.dumps(
                [config_id, preview_id, revision]).encode())
            if retry_hash in self._results:
                cached = self._results[retry_hash]
                if cached['request'] != request_hash:
                    raise ServiceError('IDEMPOTENCY_CONFLICT', 409,
                                       '멱등 키가 다른 요청에 사용되었습니다.')
                return copy.deepcopy(cached['result'])
            try:
                previous = self.storage.lookup_retry(retry_hash)
            except sqlite3.Error:
                raise ServiceError('DB_UNAVAILABLE', 503,
                                   '저널을 읽을 수 없습니다.') from None
            if previous:
                raise ServiceError('OPERATION_ALREADY_RECORDED', 409,
                                   '이미 기록된 요청입니다. 현재 상태를 확인하세요.')
            preview = self._previews.get(preview_id)
            if preview is None or preview['config'] != config_id or (
                    preview['session'] != session_id):
                raise ServiceError('PREVIEW_DENIED', 403,
                                   '유효한 변경 검토가 필요합니다.')
            result = preview['result']
            if time.time() >= result['expiresAt']:
                raise ServiceError('PREVIEW_EXPIRED', 409,
                                   '변경 검토가 만료되었습니다.')
            if revision != preview['revision']:
                raise ServiceError('REVISION_CONFLICT', 409, '버전이 다릅니다.')
            if result['errors']:
                raise ServiceError('VALIDATION_FAILED', 422,
                                   '검증 오류를 해결하세요.', result['errors'])
            lock_path = self.data_dir / (config_id + '.lock')
            try:
                with filelock.FileLock(lock_path, timeout=0):
                    saved = self._save_locked(
                        config_id, path, preview, retry_hash)
            except filelock.Timeout:
                raise ServiceError('FILE_LOCKED', 423,
                                   '다른 저장이 진행 중입니다.') from None
            self._results[retry_hash] = {'request': request_hash,
                                         'result': copy.deepcopy(saved)}
            return saved

    def _save_locked(self, config_id, path, preview, retry_hash):
        before, _ = _read(self._path(config_id, preview['session']))
        _check_revision(before, preview['revision'])
        after_hash = storage.digest(preview['content'])
        try:
            operation_id, backup_id = self.storage.prepare(
                config_id, storage.digest(before), after_hash, retry_hash)
        except sqlite3.Error:
            raise ServiceError('DB_UNAVAILABLE', 503,
                               '저널을 기록할 수 없습니다.') from None
        try:
            self.storage.write_backup(backup_id, config_id, before)
        except (OSError, sqlite3.Error):
            raise ServiceError('BACKUP_FAILED', 500,
                               '백업에 실패하여 저장을 중단했습니다.') from None
        try:
            self._path(config_id, preview['session'])
            storage.atomic_replace(path, preview['content'],
                                   preview['revision'])
        except FileExistsError:
            raise ServiceError('REVISION_CONFLICT', 409,
                               '원본이 외부에서 변경되었습니다.') from None
        except OSError:
            raise ServiceError('WRITE_FAILED', 500,
                               '파일 저장에 실패했습니다.') from None
        warnings = []
        try:
            self.storage.finish(operation_id)
        except sqlite3.Error:
            warnings.append('HISTORY_PENDING')
        return {'configId': config_id, 'revision': after_hash,
                'backupId': backup_id, 'warnings': warnings}

    def list_backups(self, config_id: str, session_id: str) -> list[dict]:
        """선택된 설정의 백업 메타데이터를 반환한다."""
        with self._lock:
            self._path(config_id, session_id)
            try:
                return self.storage.backups(config_id)
            except sqlite3.Error:
                raise ServiceError('DB_UNAVAILABLE', 503,
                                   '백업 목록을 읽을 수 없습니다.') from None

    def _recover(self) -> None:
        for row in self.storage.pending():
            try:
                content, _ = _read(_canonical(row['path']))
                current = storage.digest(content)
                if current == row['after_hash']:
                    state = 'COMMITTED'
                elif current == row['before_hash']:
                    state = 'ABORTED'
                else:
                    state = 'NEEDS_REVIEW'
            except ServiceError:
                state = 'NEEDS_REVIEW'
            self.storage.finish(row['id'], state)

    def close(self) -> None:
        """서비스 리소스와 메모리 비밀값을 해제한다."""
        with self._lock:
            self._configs.clear()
            self._previews.clear()
            self._results.clear()
            self.storage.close()


def _canonical(raw_path: str | pathlib.Path) -> pathlib.Path:
    # 금지 경로는 resolve/stat/read보다 먼저 어휘상 검사한다.
    candidate = pathlib.Path(os.path.abspath(raw_path))
    _deny_forbidden(candidate)
    try:
        canonical = candidate.resolve(strict=True)
        _deny_forbidden(canonical)
        if canonical != candidate or not canonical.is_file():
            raise ServiceError('PATH_DENIED', 403,
                               '일반 정규 파일만 선택할 수 있습니다.')
        return canonical
    except OSError:
        raise ServiceError('FILE_MISSING', 404,
                           '선택한 파일을 읽을 수 없습니다.') from None


def _deny_forbidden(path: pathlib.Path) -> None:
    normalized = str(path).replace('\\', '/').casefold().rstrip('/')
    if normalized == 'd:/work/security' or normalized.startswith(
            'd:/work/security/'):
        raise ServiceError('PATH_DENIED', 403,
                           '보안 정책에 의해 접근이 거부되었습니다')


def _read(path: pathlib.Path) -> tuple[bytes, Any]:
    try:
        if path.stat().st_size > 4 * 1024 * 1024:
            raise ServiceError('FILE_TOO_LARGE', 413, '파일 크기 제한 초과입니다.')
        content = path.read_bytes()
        return content, tomlkit.parse(content.decode('utf-8'))
    except (ValueError, UnicodeError):
        raise ServiceError('INVALID_TOML', 422,
                           '유효한 UTF-8 TOML 파일이 아닙니다.') from None
    except OSError:
        raise ServiceError('FILE_MISSING', 404,
                           '파일을 읽을 수 없습니다.') from None


def _check_revision(content: bytes, revision: str) -> None:
    if storage.digest(content) != revision:
        raise ServiceError('REVISION_CONFLICT', 409,
                           '원본이 외부에서 변경되었습니다.')


def _check_operation(operation: Any) -> None:
    if not isinstance(operation, dict):
        raise ServiceError('BAD_REQUEST', 400, '패치 객체가 필요합니다.')
    path = operation.get('path')
    op = operation.get('op')
    allowed = ({'op', 'path', 'value'} if op == 'set' else
               {'op', 'path', 'name'} if op in ('rename', 'clone') else
               {'op', 'path'})
    if (op not in ('set', 'unset', 'rename', 'clone')
            or set(operation) != allowed
            or not isinstance(path, list) or not path or len(path) > 32
            or any(not isinstance(key, str) or not key for key in path)
            or (op == 'set' and 'value' not in operation)
            or (op == 'set' and _contains_redacted_marker(operation.get('value')))
            or (op in ('rename', 'clone') and
                (len(path) != 2 or path[0] != 'mcp_servers'
                 or not isinstance(operation.get('name'), str)
                 or not operation['name'].strip()))):
        raise ServiceError('BAD_REQUEST', 400, '패치 경로 또는 연산 오류입니다.')


def _contains_redacted_marker(value: Any) -> bool:
    if isinstance(value, dict):
        return (value.get('redacted') is True or
                value.get('unchanged') is True or any(
            _contains_redacted_marker(child) for child in value.values())
                )
    if isinstance(value, list):
        return any(_contains_redacted_marker(child) for child in value)
    return False


def _apply_mcp_structure(document: Any, operation: dict[str, Any],
                         schema: dict[str, Any]) -> None:
    path, name = operation['path'], operation['name']
    servers = document.get('mcp_servers')
    if not isinstance(servers, dict) or path[1] not in servers:
        raise KeyError(path[1])
    if name in servers:
        raise ValueError('duplicate')
    source = servers[path[1]]
    if operation['op'] == 'rename':
        renamed = copy.deepcopy(source)
        del servers[path[1]]
        servers[name] = renamed
    else:
        cloned = copy.deepcopy(source)
        _remove_sensitive(cloned, ['mcp_servers', name], schema)
        servers[name] = cloned


def _remove_sensitive(node: Any, path: list[str], schema: dict | None) -> None:
    if isinstance(node, dict):
        for key in list(node):
            child_path = path + [str(key)]
            if schema_module.is_sensitive(child_path):
                del node[key]
            else:
                value = node[key]
                if isinstance(value, str) and schema_module.masked(
                        value, schema, child_path) != value:
                    del node[key]
                else:
                    _remove_sensitive(value, child_path, schema)
    elif isinstance(node, list):
        for index in range(len(node) - 1, -1, -1):
            value = node[index]
            if isinstance(value, str) and schema_module.masked(
                    value, schema, path) != value:
                del node[index]
        for value in node:
            _remove_sensitive(value, path, schema)


def _validate_touched_mcp(schema: dict[str, Any], values: dict[str, Any],
                          operations: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Check transport-required fields only when local schema describes it."""
    root = schema.get('properties', {})
    servers_schema = root.get('mcp_servers', {}) if isinstance(root, dict) else {}
    template = (servers_schema.get('additionalProperties', {})
                if isinstance(servers_schema, dict) else {})
    properties = template.get('properties', {}) if isinstance(template, dict) else {}
    if not {'command', 'url'}.intersection(properties):
        return []
    names = set()
    for operation in operations:
        path = operation['path']
        if path[0] != 'mcp_servers' or len(path) < 2:
            continue
        names.add(operation.get('name', path[1]))
    result = []
    servers = values.get('mcp_servers', {})
    for name in names:
        server = servers.get(name)
        if not isinstance(server, dict):
            continue
        command, url = server.get('command'), server.get('url')
        has_command, has_url = 'command' in properties, 'url' in properties
        required = ('url' if has_url and url is not None else
                    'command' if has_command and command is not None else
                    'url' if has_url else 'command' if has_command else None)
        transport = ('http' if required == 'url' else 'stdio')
        if has_command and has_url and bool(command) and bool(url):
            result.append({'path': ['mcp_servers', name],
                           'message': 'MCP 전송 설정에는 command 또는 url 중 하나만 필요합니다.'})
            continue
        if required and not str(server.get(required, '')).strip():
            result.append({'path': ['mcp_servers', name, required],
                           'message': f'{transport} 전송 설정에 필수 값이 없습니다.'})
        elif required == 'url':
            try:
                target = urlsplit(str(url))
                if target.scheme not in ('http', 'https') or not target.hostname:
                    raise ValueError
            except ValueError:
                result.append({'path': ['mcp_servers', name, 'url'],
                               'message': 'HTTP URL 형식이 올바르지 않습니다.'})
    return result


def _apply(document: Any, operation: dict[str, Any]) -> None:
    node = document
    for key in operation['path'][:-1]:
        if key not in node:
            node[key] = tomlkit.table()
        node = node[key]
    key = operation['path'][-1]
    if operation['op'] == 'unset':
        if key in node:
            del node[key]
    else:
        value = operation['value']
        # unchanged marker는 값으로 쓰거나 비밀 삭제로 해석하지 않는다.
        if isinstance(value, dict) and value == {
                'redacted': True, 'unchanged': True}:
            return
        node[key] = tomlkit.item(value)


def _masked_at(document: Any, path: list[str], schema: dict) -> Any:
    node = document.unwrap()
    try:
        for key in path:
            node = node[key]
    except (KeyError, TypeError):
        return {'present': False}
    return {'present': True, 'value': schema_module.masked(node, schema, path)}
