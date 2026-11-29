"""Loopback origin과 프로세스 내부 작업 컨텍스트 경계."""

import secrets
import urllib.parse


class SecurityState:
    """앱 origin 및 서버 내부 capability 소유자를 보관한다."""

    def __init__(self, origin: str):
        parsed = urllib.parse.urlsplit(origin)
        if (parsed.scheme != 'http' or parsed.hostname != '127.0.0.1'
                or parsed.port is None or parsed.path or parsed.query
                or parsed.fragment or parsed.username or parsed.password):
            raise ValueError('정확한 IPv4 loopback origin이 필요합니다.')
        if origin != f'http://{parsed.netloc}':
            raise ValueError('정확한 IPv4 loopback origin이 필요합니다.')
        self.origin = origin
        self.host = parsed.netloc
        self.context_id = secrets.token_urlsafe(32)

    def valid_origin(self, origin: str | None) -> bool:
        """정확한 앱 출처인지 확인한다."""
        return origin == self.origin

    def clear(self) -> None:
        """종료 시 프로세스 내부 작업 컨텍스트를 폐기한다."""
        self.context_id = ''
