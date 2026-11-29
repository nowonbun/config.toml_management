"""실제 정적 UI 네트워크 회귀 검사용 격리 서버 프로세스."""

import json
import pathlib
import socket
import sys

import uvicorn

from control_center import api
from control_center import core


class _FixedPicker:

    def __init__(self, path: pathlib.Path):
        self._path = path

    def choose_file(self) -> pathlib.Path:
        return self._path


def main() -> None:
    """시험 프로세스의 stdout pipe로만 부트스트랩 정보를 전달한다."""
    data_dir = pathlib.Path(sys.argv[1])
    static_dir = pathlib.Path(sys.argv[2])
    service = core.ConfigService(data_dir, schema={
        'type': 'object', 'properties': {
            'model': {'type': 'string'}, 'api_key': {'type': 'string'},
        },
    })
    picker = _FixedPicker(data_dir.parent / 'config.toml')
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(('127.0.0.1', 0))
        listener.listen(128)
        port = listener.getsockname()[1]
        origin = f'http://127.0.0.1:{port}'

        def shutdown() -> None:
            server.should_exit = True

        app = api.create_app(service, origin, picker=picker, static_dir=static_dir,
                             shutdown=shutdown)
        server = uvicorn.Server(uvicorn.Config(
            app, access_log=False, log_level='warning', proxy_headers=False,
            timeout_graceful_shutdown=2,
        ))
        print(json.dumps({'origin': origin,
                          'token': app.state.security.bootstrap_token}),
              flush=True)
        try:
            server.run(sockets=[listener])
        finally:
            service.close()


if __name__ == '__main__':
    main()
