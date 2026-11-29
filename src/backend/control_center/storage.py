"""값 본문을 기록하지 않는 SQLite 저널과 원자 파일 교체."""

from __future__ import annotations

import hashlib
import os
import pathlib
import sqlite3
import uuid


def protect_path(path: pathlib.Path) -> None:
    """사용자 전용 권한을 부여하고 Windows에서는 상속 DACL을 차단한다."""
    if os.name != 'nt':
        path.chmod(0o700 if path.is_dir() else 0o600)
        return
    import win32api
    import win32con
    import win32security
    import ntsecuritycon
    token = win32security.OpenProcessToken(
        win32api.GetCurrentProcess(), win32security.TOKEN_QUERY)
    try:
        user = win32security.GetTokenInformation(
            token, win32security.TokenUser)[0]
        acl = win32security.ACL()
        flags = (win32con.OBJECT_INHERIT_ACE | win32con.CONTAINER_INHERIT_ACE
                 if path.is_dir() else 0)
        acl.AddAccessAllowedAceEx(win32security.ACL_REVISION, flags,
                                 ntsecuritycon.FILE_ALL_ACCESS, user)
        system = win32security.CreateWellKnownSid(
            win32security.WinLocalSystemSid, None)
        acl.AddAccessAllowedAceEx(win32security.ACL_REVISION, flags,
                                 ntsecuritycon.FILE_ALL_ACCESS, system)
        win32security.SetNamedSecurityInfo(str(path),
            win32security.SE_FILE_OBJECT,
            win32security.DACL_SECURITY_INFORMATION |
            win32security.PROTECTED_DACL_SECURITY_INFORMATION,
            None, None, acl, None)
    finally:
        token.Close()


def copy_permissions(source: pathlib.Path, target: pathlib.Path) -> None:
    """교체 임시 파일에 원본 DACL 또는 POSIX mode를 복사한다."""
    if os.name == 'nt':
        import win32security
        descriptor = win32security.GetFileSecurity(
            str(source), win32security.DACL_SECURITY_INFORMATION)
        control = descriptor.GetSecurityDescriptorControl()[0]
        protection = (win32security.PROTECTED_DACL_SECURITY_INFORMATION
                      if control & win32security.SE_DACL_PROTECTED else
                      win32security.UNPROTECTED_DACL_SECURITY_INFORMATION)
        win32security.SetNamedSecurityInfo(str(target),
            win32security.SE_FILE_OBJECT,
            win32security.DACL_SECURITY_INFORMATION | protection,
            None, None, descriptor.GetSecurityDescriptorDacl(), None)
    else:
        target.chmod(source.stat().st_mode)


def digest(content: bytes) -> str:
    """바이트 revision을 계산한다."""
    return 'sha256:' + hashlib.sha256(content).hexdigest()


def _check_no_alias(path: pathlib.Path) -> None:
    """존재하는 조상부터 확인하여 symlink/junction을 따라가지 않는다."""
    for part in reversed((path, *path.parents)):
        if part.is_symlink() or (os.name == 'nt' and part.is_junction()):
            raise sqlite3.DatabaseError('앱 데이터 링크 경로는 허용되지 않습니다.')
    if path.resolve() != path:
        raise sqlite3.DatabaseError('앱 데이터 경로가 정규 경로와 다릅니다.')


class Storage:
    """단일 앱 writer를 위한 앱 상태 저장소."""

    def __init__(self, directory: pathlib.Path):
        lexical = pathlib.Path(os.path.abspath(directory))
        normalized = str(lexical).replace('\\', '/').casefold().rstrip('/')
        if normalized == 'd:/work/security' or normalized.startswith(
                'd:/work/security/'):
            raise PermissionError('보안 정책에 의해 접근이 거부되었습니다')
        _check_no_alias(lexical)
        self.directory = lexical.resolve()
        resolved = str(self.directory).replace('\\', '/').casefold().rstrip('/')
        if resolved == 'd:/work/security' or resolved.startswith(
                'd:/work/security/'):
            raise PermissionError('보안 정책에 의해 접근이 거부되었습니다')
        for child in ('backups', 'app.sqlite3', 'app.sqlite3-wal',
                      'app.sqlite3-shm'):
            _check_no_alias(self.directory / child)
        if self.directory.exists():
            existing = {entry.name for entry in self.directory.iterdir()}
            allowed = {'app.sqlite3', 'app.sqlite3-wal', 'app.sqlite3-shm',
                       'backups'}
            unexpected = {name for name in existing
                          if name not in allowed and not name.endswith('.lock')}
            if unexpected:
                raise sqlite3.DatabaseError('앱 전용 데이터 폴더가 아닙니다.')
        self.directory.mkdir(parents=True, exist_ok=True)
        self.backup_dir = self.directory / 'backups'
        self.backup_dir.mkdir(exist_ok=True)
        protect_path(self.directory)
        protect_path(self.backup_dir)
        self.db = sqlite3.connect(self.directory / 'app.sqlite3',
                                  check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        if self.db.execute('PRAGMA user_version').fetchone()[0] > 1:
            self.db.close()
            raise sqlite3.DatabaseError('지원하지 않는 데이터베이스 버전입니다.')
        self.db.execute('PRAGMA foreign_keys=ON')
        self.db.execute('PRAGMA busy_timeout=5000')
        self.db.execute('PRAGMA journal_mode=WAL')
        if self.db.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
            raise sqlite3.DatabaseError('앱 데이터베이스 무결성 검사 실패')
        self.db.executescript('''
            CREATE TABLE IF NOT EXISTS configs(
                id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE);
            CREATE TABLE IF NOT EXISTS backups(
                id TEXT PRIMARY KEY, config_id TEXT NOT NULL
                REFERENCES configs(id), hash TEXT NOT NULL,
                byte_size INTEGER NOT NULL CHECK(byte_size>=0));
            CREATE TABLE IF NOT EXISTS operations(
                id TEXT PRIMARY KEY, config_id TEXT NOT NULL
                REFERENCES configs(id), state TEXT NOT NULL,
                before_hash TEXT NOT NULL, after_hash TEXT NOT NULL,
                backup_id TEXT NOT NULL, retry_hash TEXT UNIQUE NOT NULL);
            PRAGMA user_version=1;
        ''')
        self.db.commit()
        protect_path(self.directory / 'app.sqlite3')

    def register(self, path: pathlib.Path) -> str:
        """경로를 등록하고 안정적인 config ID를 반환한다."""
        row = self.db.execute('SELECT id FROM configs WHERE path=?',
                              (str(path),)).fetchone()
        if row:
            return row['id']
        config_id = str(uuid.uuid4())
        with self.db:
            self.db.execute('INSERT INTO configs VALUES (?,?)',
                            (config_id, str(path)))
        return config_id

    def prepare(self, config_id: str, before_hash: str, after_hash: str,
                retry_hash: str) -> tuple[str, str]:
        """파일 변경 전에 내구성 있는 PREPARED 저널을 커밋한다."""
        operation_id, backup_id = str(uuid.uuid4()), str(uuid.uuid4())
        with self.db:
            self.db.execute('INSERT INTO operations VALUES (?,?,?,?,?,?,?)',
                            (operation_id, config_id, 'PREPARED', before_hash,
                             after_hash, backup_id, retry_hash))
        return operation_id, backup_id

    def write_backup(self, backup_id: str, config_id: str,
                     content: bytes) -> None:
        """백업을 fsync하고 해시 확인 후 인덱스를 커밋한다."""
        path = self.backup_dir / backup_id
        with path.open('xb') as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        protect_path(path)
        if digest(path.read_bytes()) != digest(content):
            raise OSError('백업 해시 검증 실패')
        with self.db:
            self.db.execute('INSERT INTO backups VALUES (?,?,?,?)',
                            (backup_id, config_id, digest(content), len(content)))

    def finish(self, operation_id: str, state: str = 'COMMITTED') -> None:
        """저널 상태를 갱신한다."""
        with self.db:
            self.db.execute('UPDATE operations SET state=? WHERE id=?',
                            (state, operation_id))

    def lookup_retry(self, retry_hash: str):
        """중복 저장 방지용 저널을 조회한다."""
        return self.db.execute('SELECT * FROM operations WHERE retry_hash=?',
                               (retry_hash,)).fetchone()

    def backups(self, config_id: str) -> list[dict]:
        """원본 값·백업 경로를 제외한 이력을 반환한다."""
        rows = self.db.execute('SELECT * FROM backups WHERE config_id=?',
                               (config_id,)).fetchall()
        return [{'backupId': row['id'], 'revision': row['hash'],
                 'byteSize': row['byte_size']} for row in rows]

    def pending(self):
        """복구할 저널과 대상 정규 경로를 반환한다."""
        return self.db.execute('''SELECT operations.*, configs.path
            FROM operations JOIN configs ON config_id=configs.id
            WHERE state='PREPARED' ''').fetchall()

    def operation_states(self) -> list[str]:
        """진단용 상태 목록만 반환한다."""
        return [row[0] for row in self.db.execute(
            'SELECT state FROM operations ORDER BY rowid')]

    def close(self) -> None:
        """SQLite 연결을 닫는다."""
        self.db.close()


def atomic_replace(path: pathlib.Path, content: bytes,
                   expected_revision: str) -> None:
    """같은 디렉터리 임시 파일을 동기화하고 최종 해시 확인 후 교체한다."""
    temporary = path.parent / ('.' + uuid.uuid4().hex + '.tmp')
    try:
        with temporary.open('xb') as stream:
            copy_permissions(path, temporary)
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        if digest(path.read_bytes()) != expected_revision:
            raise FileExistsError('REVISION_CONFLICT')
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
