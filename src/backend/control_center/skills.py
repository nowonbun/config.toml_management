"""제한된 범위의 읽기 전용 Skills Explorer."""

from __future__ import annotations

import os
import ntpath
import pathlib
import re
import secrets
import stat
import threading
from typing import Any

import yaml


_MAX_FILES = 2000
_MAX_DEPTH = 8
_MAX_NODES = 10000
_MAX_TEXT = 512 * 1024
_MAX_FRONT_MATTER = 64 * 1024
_MAX_SKILL = 1000
_LINK = re.compile(r"!?\[[^\]]*\]\(([^)]+)\)")


def _plain_directory(path: pathlib.Path) -> bool:
    if _lexically_forbidden(os.fspath(path)):
        raise SkillsDenied('보안 정책에 의해 접근이 거부되었습니다')
    try:
        _safe_path(path.parent)
        info = path.lstat()
    except (OSError, SkillsError):
        return False
    return (stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode)
            and not getattr(info, 'st_file_attributes', 0) & 0x400)


class SkillsError(RuntimeError):
    """안전하지 않거나 더 이상 유효하지 않은 읽기 요청."""


class SkillsDenied(SkillsError):
    """금지된 경로 접근을 거부한다."""


def _lexically_forbidden(value: str) -> bool:
    # This check intentionally precedes normalization, resolution, stat, and reads.
    candidate = value.replace('\\', '/').casefold()
    for prefix in ('//?/', '//./', '/??/'):
        if candidate.startswith(prefix):
            return True
    if candidate.startswith('//'):
        return True
    candidate = ntpath.normpath(candidate).replace('\\', '/')
    return candidate == 'd:/work/security' or candidate.startswith('d:/work/security/')


def _safe_path(value: pathlib.Path) -> pathlib.Path:
    raw = os.fspath(value)
    if _lexically_forbidden(raw):
        raise SkillsDenied('보안 정책에 의해 접근이 거부되었습니다')
    path = pathlib.Path(os.path.abspath(os.path.normpath(raw)))
    # Check lexical ancestors before resolution so junctions/symlinks are never followed.
    for ancestor in reversed((path, *path.parents)):
        if _lexically_forbidden(os.fspath(ancestor)):
            raise SkillsDenied('보안 정책에 의해 접근이 거부되었습니다')
        try:
            info = ancestor.lstat()
        except OSError as error:
            raise SkillsError('선택한 폴더를 읽을 수 없습니다.') from error
        if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & getattr(stat, 'FILE_ATTRIBUTE_REPARSE_POINT', 0x400):
            raise SkillsError('심볼릭 링크가 포함된 폴더는 허용되지 않습니다.')
    resolved = path.resolve(strict=True)
    canonical = os.fspath(resolved)
    if _lexically_forbidden(canonical):
        raise SkillsDenied('보안 정책에 의해 접근이 거부되었습니다')
    return resolved


class SkillsService:
    """세션별 opaque ID를 제공하는 메모리 전용 인덱서."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._roots: dict[str, dict[str, Any]] = {}
        self._file_ids: dict[str, str] = {}

    def open_root(self, selected: pathlib.Path, session_id: str) -> dict[str, Any]:
        with self._lock:
            return self._open_root(selected, session_id)

    def _open_root(self, selected: pathlib.Path, session_id: str) -> dict[str, Any]:
        chosen = _safe_path(selected)
        if not _plain_directory(chosen):
            raise SkillsError('폴더를 읽을 수 없습니다.')
        candidates = [chosen / 'skills', chosen / '.agents' / 'skills']
        base = next((p for p in candidates if _plain_directory(p)), None)
        if base is None and chosen.name.casefold() == 'skills':
            base = chosen
        if base is None:
            base = chosen
        base = _safe_path(base)
        root_id = secrets.token_urlsafe(24)
        record = {'session': session_id, 'base': base, 'index': {}, 'file_ids': {},
                  'skill_ids': {}}
        if len(self._roots) >= 64 or sum(
                1 for item in self._roots.values()
                if item['session'] == session_id) >= 8:
            raise SkillsError('열려 있는 스킬 루트 한도에 도달했습니다.')
        record['index'] = self._scan(base, record['file_ids'])
        self._roots[root_id] = record
        return self._catalog(root_id, record)

    def catalog(self, root_id: str, session_id: str) -> dict[str, Any]:
        with self._lock:
            return self._catalog_root(root_id, session_id)

    def _catalog_root(self, root_id: str, session_id: str) -> dict[str, Any]:
        record = self._record(root_id, session_id)
        record['index'] = self._scan(record['base'], record['file_ids'])
        return self._catalog(root_id, record)

    def get_file(self, root_id: str, file_id: str, session_id: str) -> dict[str, Any]:
        with self._lock:
            return self._get_file(root_id, file_id, session_id)

    def _get_file(self, root_id: str, file_id: str, session_id: str) -> dict[str, Any]:
        record = self._record(root_id, session_id)
        found = record['index'].get(file_id)
        if found is None or found['kind'] != 'text':
            raise SkillsError('파일을 읽을 수 없습니다.')
        path: pathlib.Path = found['absolute']
        self._check_file(record['base'], path)
        raw = self._read_bounded(record['base'], path, _MAX_TEXT)
        if len(raw) > _MAX_TEXT or b'\x00' in raw:
            raise SkillsError('파일 미리보기를 제공할 수 없습니다.')
        try:
            content = raw.decode('utf-8')
        except UnicodeDecodeError as error:
            raise SkillsError('파일 미리보기를 제공할 수 없습니다.') from error
        refs = self._references(record['base'], path, content, record['index'])
        return {'fileId': file_id, 'path': found['path'], 'content': content,
                'language': 'markdown' if path.suffix.casefold() == '.md' else 'text',
                'references': refs}

    def _record(self, root_id: str, session_id: str) -> dict[str, Any]:
        with self._lock:
            record = self._roots.get(root_id)
            if record is None or record['session'] != session_id:
                raise SkillsError('요청을 허용할 수 없습니다.')
            return record

    def clear(self) -> None:
        with self._lock:
            self._roots.clear()
            self._file_ids.clear()

    def _scan(self, base: pathlib.Path, file_ids: dict[str, str]) -> dict[str, dict[str, Any]]:
        base = _safe_path(base)
        index: dict[str, dict[str, Any]] = {}
        count = 0
        nodes = 0
        truncated = False
        self._scan_warnings: list[str] = []
        if not _plain_directory(base):
            raise SkillsError('선택한 폴더를 읽을 수 없습니다.')
        for current, dirs, files in os.walk(base, followlinks=False):
            nodes += 1
            if nodes > _MAX_NODES:
                truncated = True
                self._scan_warnings.append('항목 수 제한으로 일부 폴더가 생략되었습니다.')
                break
            current_path = pathlib.Path(current)
            rel_depth = len(current_path.relative_to(base).parts)
            admitted = []
            for d in sorted(dirs):
                candidate_dir = current_path / d
                if _lexically_forbidden(os.fspath(candidate_dir)) or rel_depth >= _MAX_DEPTH:
                    if rel_depth >= _MAX_DEPTH:
                        self._scan_warnings.append('폴더 깊이 제한으로 일부 폴더가 생략되었습니다.')
                    continue
                try:
                    info = candidate_dir.lstat()
                except SkillsError:
                    self._scan_warnings.append('안전 경계 또는 읽기 상태 문제로 일부 파일을 생략했습니다.')
                    continue
                except OSError:
                    self._scan_warnings.append('읽을 수 없는 폴더를 생략했습니다.')
                    continue
                if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 0x400:
                    continue
                admitted.append(d)
            dirs[:] = admitted
            for name in sorted(files):
                if count >= _MAX_FILES:
                    truncated = True
                    dirs[:] = []
                    break
                path = current_path / name
                rel = path.relative_to(base).as_posix()
                if _lexically_forbidden(os.fspath(path)) or path.is_symlink():
                    continue
                try:
                    self._check_file(base, path)
                    info = path.lstat()
                    if not stat.S_ISREG(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 0x400:
                        continue
                    kind = ('binary' if info.st_size > _MAX_TEXT or
                            path.suffix.casefold() in {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.zip'}
                            else 'text')
                    if kind == 'text':
                        sample = self._read_sample(base, path)
                        if b'\x00' in sample:
                            kind = 'binary'
                    if path.name.casefold() == 'skill.md' and kind == 'text':
                        kind = 'text'
                    count += 1
                    file_id = file_ids.setdefault(rel, secrets.token_urlsafe(18))
                    index[file_id] = {'path': rel, 'absolute': path,
                                      'size': info.st_size, 'kind': kind}
                except SkillsError:
                    self._scan_warnings.append('안전 경계 또는 읽기 상태 문제로 일부 파일을 생략했습니다.')
                    continue
                except OSError:
                    self._scan_warnings.append('읽을 수 없는 파일을 생략했습니다.')
                    continue
            if truncated:
                break
        self._truncated = truncated
        return index

    @staticmethod
    def _read_sample(base: pathlib.Path, path: pathlib.Path) -> bytes:
        SkillsService._check_file(base, path)
        try:
            before = path.lstat()
            with path.open('rb') as stream:
                sample = stream.read(4096)
            after = path.lstat()
        except OSError as error:
            raise SkillsError('파일을 읽을 수 없습니다.') from error
        if before.st_ino != after.st_ino or before.st_mtime_ns != after.st_mtime_ns:
            raise SkillsError('파일을 읽을 수 없습니다.')
        SkillsService._check_file(base, path)
        return sample

    @staticmethod
    def _read_bounded(base: pathlib.Path, path: pathlib.Path, limit: int) -> bytes:
        SkillsService._check_file(base, path)
        try:
            before = path.lstat()
            with path.open('rb') as stream:
                raw = stream.read(limit + 1)
            after = path.lstat()
        except OSError as error:
            raise SkillsError('파일을 읽을 수 없습니다.') from error
        if (before.st_ino != after.st_ino or before.st_size != after.st_size or
                before.st_mtime_ns != after.st_mtime_ns or len(raw) > limit):
            raise SkillsError('파일 미리보기를 제공할 수 없습니다.')
        SkillsService._check_file(base, path)
        return raw

    @staticmethod
    def _check_file(base: pathlib.Path, path: pathlib.Path) -> None:
        try:
            if _safe_path(base) != base:
                raise SkillsError('파일을 읽을 수 없습니다.')
            if _lexically_forbidden(os.fspath(path)):
                raise SkillsError('파일을 읽을 수 없습니다.')
            rel = path.relative_to(base)
            chain = [base]
            cursor = base
            for part in rel.parts:
                cursor = cursor / part
                chain.append(cursor)
            for item in chain:
                if _lexically_forbidden(os.fspath(item)):
                    raise SkillsError('파일을 읽을 수 없습니다.')
                item_info = item.lstat()
                if stat.S_ISLNK(item_info.st_mode) or getattr(item_info, 'st_file_attributes', 0) & 0x400:
                    raise SkillsError('파일을 읽을 수 없습니다.')
            resolved = path.resolve(strict=True)
            resolved.relative_to(base)
            if _lexically_forbidden(os.fspath(resolved)) or not resolved.is_file():
                raise SkillsError('파일을 읽을 수 없습니다.')
        except (OSError, ValueError) as error:
            raise SkillsError('파일을 읽을 수 없습니다.') from error

    def _catalog(self, root_id: str, record: dict[str, Any]) -> dict[str, Any]:
        base: pathlib.Path = record['base']
        files = record['index']
        groups: dict[str, list[tuple[str, dict[str, Any]]]] = {}
        for fid, item in files.items():
            rel = pathlib.PurePosixPath(item['path'])
            parent = str(rel.parent)
            skill_parent = next((str(pathlib.PurePosixPath(*rel.parts[:i]))
                                 for i in range(len(rel.parts) - 1, 0, -1)
                                 if pathlib.PurePosixPath(*rel.parts[:i]).name.casefold() == 'skills'), None)
            del skill_parent
            groups.setdefault(parent, []).append((fid, item))
        skills_list = []
        warnings: list[str] = []
        for folder, items in sorted(groups.items()):
            entry = next(((fid, item) for fid, item in items
                          if pathlib.PurePosixPath(item['path']).name.casefold() == 'skill.md'), None)
            if entry is None:
                continue
            fid, skill_file = entry
            name = pathlib.PurePosixPath(folder).name if folder != '.' else base.name
            description = ''
            skill_warnings = []
            try:
                text = self._read_bounded(base, skill_file['absolute'], _MAX_TEXT).decode('utf-8')
                metadata = self._metadata(text)
                metadata_name = metadata.get('name') if isinstance(metadata, dict) else None
                metadata_description = metadata.get('description') if isinstance(metadata, dict) else None
                name = (metadata_name[:120] if isinstance(metadata_name, str) and metadata_name.strip()
                        else pathlib.PurePosixPath(folder).name or base.name)
                description = (metadata_description[:500]
                               if isinstance(metadata_description, str) else '')
                if not isinstance(metadata_name, str) or not metadata_name.strip() or not description:
                    skill_warnings.append('SKILL.md 메타데이터에 이름 또는 설명이 없습니다.')
            except (OSError, UnicodeError, ValueError, RecursionError,
                    SkillsError, yaml.YAMLError):
                skill_warnings.append('SKILL.md 메타데이터를 읽을 수 없습니다.')
            prefix = '' if folder == '.' else folder + '/'
            skill_items = [(file_id, item) for file_id, item in files.items()
                           if item['path'] == (folder + '/SKILL.md' if folder != '.' else 'SKILL.md')
                           or item['path'].startswith(prefix)]
            skill_files = [dict(fileId=file_id, path=item['path'], kind=item['kind'], byteSize=item['size'])
                           for file_id, item in skill_items]
            skill_id = record['skill_ids'].setdefault(folder, 'skill_' + fid)
            skills_list.append({'skillId': skill_id, 'name': name,
                                'description': description, 'entryFileId': fid,
                                'files': skill_files, 'warnings': skill_warnings})
        if len(skills_list) > _MAX_SKILL:
            skills_list = skills_list[:_MAX_SKILL]
            warnings.append('스킬 개수 제한에 도달했습니다.')
        if getattr(self, '_truncated', False):
            warnings.append('파일 수 제한으로 일부 항목이 생략되었습니다.')
        warnings.extend(getattr(self, '_scan_warnings', []))
        return {'rootId': root_id, 'displayPath': str(base), 'skills': skills_list,
                'warnings': warnings}

    @staticmethod
    def _metadata(content: str) -> Any:
        if not content.startswith('---'):
            return {}
        parts = content.splitlines()
        if len(parts) > 1:
            try:
                end = parts.index('---', 1)
            except ValueError:
                return {}
            block = '\n'.join(parts[1:end])
            if len(block.encode('utf-8')) > _MAX_FRONT_MATTER:
                raise ValueError('front matter exceeds the metadata limit')
            return yaml.safe_load(block) or {}
        return {}

    def _references(self, base: pathlib.Path, source: pathlib.Path, content: str,
                    index: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
        refs = []
        by_path = {item['path']: (fid, item) for fid, item in index.items()}
        for match in _LINK.finditer(content):
            target = match.group(1).strip().split('#', 1)[0].split('?', 1)[0]
            if not target or re.match(r'^[a-zA-Z][a-zA-Z0-9+.-]*:', target) or target.startswith('/'):
                continue
            try:
                lexical = pathlib.Path(os.path.abspath(os.path.normpath(source.parent / pathlib.PurePosixPath(target))))
                if _lexically_forbidden(os.fspath(lexical)):
                    refs.append({'label': target, 'target': target, 'status': 'blocked'})
                    continue
                rel = lexical.relative_to(base).as_posix()
                if rel in by_path:
                    refs.append({'label': target, 'target': target, 'status': 'resolved',
                                 'fileId': by_path[rel][0]})
                else:
                    refs.append({'label': target, 'target': target, 'status': 'unresolved'})
            except (ValueError, OSError):
                refs.append({'label': target, 'target': target, 'status': 'blocked'})
        return refs
