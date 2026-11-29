"""브라우저 전용 로컬 세션 경계."""

import secrets
import threading
import time
import urllib.parse


class Session:
    """만료 시각이 있는 CSRF 토큰."""

    def __init__(self):
        self.csrf_token = secrets.token_urlsafe(32)
        self.expires_at = time.monotonic() + 3600


class SecurityState:
    """프로세스 내부 부트스트랩 및 세션 상태."""

    def __init__(self, origin: str):
        parsed = urllib.parse.urlsplit(origin)
        if (parsed.scheme != 'http' or parsed.hostname != '127.0.0.1'
                or parsed.port is None or parsed.path or parsed.query
                or parsed.fragment or parsed.username or parsed.password):
            raise ValueError('정확한 IPv4 loopback origin이 필요합니다.')
        self.origin = origin
        self.host = parsed.netloc
        self.bootstrap_token = secrets.token_urlsafe(32)
        self._bootstrap_expires_at = time.monotonic() + 120
        self._sessions: dict[str, Session] = {}
        self._lock = threading.Lock()

    def exchange(self, token: str) -> tuple[str, str] | None:
        """일회 토큰을 세션과 CSRF 토큰으로 교환한다."""
        with self._lock:
            if (not self.bootstrap_token
                    or time.monotonic() > self._bootstrap_expires_at
                    or not secrets.compare_digest(token, self.bootstrap_token)):
                return None
            self.bootstrap_token = ''
            session_id = secrets.token_urlsafe(32)
            session = Session()
            self._sessions[session_id] = session
            return session_id, session.csrf_token

    def valid_origin(self, origin: str | None) -> bool:
        """정확한 앱 출처인지 확인한다."""
        return origin == self.origin

    def session(self, session_id: str | None) -> Session | None:
        """유효한 세션만 반환한다."""
        with self._lock:
            session = self._sessions.get(session_id or '')
            if session is not None and session.expires_at > time.monotonic():
                return session
            self._sessions.pop(session_id or '', None)
            return None

    def clear(self) -> None:
        """종료 시 메모리 자격 증명을 폐기한다."""
        with self._lock:
            self.bootstrap_token = ''
            self._sessions.clear()
