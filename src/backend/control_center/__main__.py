"""python -m control_center 로컬 실행기."""

import argparse
import json
import os
import pathlib
import socket
import threading
import time
import tkinter
import webbrowser

import jsonschema
import platformdirs
import uvicorn

from control_center import api
from control_center import core
from control_center import dialogs
from control_center import schema as schema_module


class PathDeniedError(ValueError):
    """정책에서 금지한 경로."""


def _guard_path(path: str | pathlib.Path) -> pathlib.Path:
    """정규화한 lexical 및 실제 경로의 금지 경계를 확인한다."""
    candidate = pathlib.Path(os.path.abspath(path))
    forbidden = os.path.normcase('D:/work/security').replace('\\', '/')
    lexical = os.path.normcase(str(candidate)).replace('\\', '/')
    if lexical == forbidden or lexical.startswith(forbidden + '/'):
        raise PathDeniedError('보안 정책에 의해 접근이 거부되었습니다')
    candidate = candidate.resolve()
    resolved = os.path.normcase(str(candidate)).replace('\\', '/')
    if resolved == forbidden or resolved.startswith(forbidden + '/'):
        raise PathDeniedError('보안 정책에 의해 접근이 거부되었습니다')
    return candidate


def _schema(path: str | None) -> dict | None:
    if path is None:
        return None
    candidate = _guard_path(path)
    if candidate.stat().st_size > 2 * 1024 * 1024:
        raise ValueError('스키마 크기 제한을 초과했습니다.')
    schema = json.loads(candidate.read_text(encoding='utf-8'))
    if not isinstance(schema, dict):
        raise ValueError('스키마는 JSON 객체여야 합니다.')
    jsonschema.Draft7Validator.check_schema(schema)
    return schema_module.prepare_schema(schema)


def main(argv: list[str] | None = None) -> int:
    """loopback 서버와 메인 스레드 네이티브 선택기를 실행한다."""
    parser = argparse.ArgumentParser(description='Codex Control Center')
    parser.add_argument('--port', type=int, default=0)
    parser.add_argument('--data-dir', type=pathlib.Path)
    parser.add_argument('--schema', help='명시적으로 선택한 로컬 JSON Schema')
    parser.add_argument('--no-browser', action='store_true')
    parser.add_argument('--no-dialogs', action='store_true')
    parser.add_argument('--static-dir', type=pathlib.Path)
    arguments = parser.parse_args(argv)
    if not 0 <= arguments.port <= 65535:
        parser.error('port는 0~65535 범위여야 합니다.')
    try:
        schema = _schema(arguments.schema)
    except PathDeniedError:
        parser.error('보안 정책에 의해 접근이 거부되었습니다. 경로를 수동 확인하세요.')
    except (OSError, ValueError, jsonschema.SchemaError):
        parser.error('로컬 스키마를 확인할 수 없습니다. 파일을 수동 확인하세요.')
    try:
        data_dir = _guard_path(arguments.data_dir or pathlib.Path(
            platformdirs.user_data_dir('CodexControlCenter')))
        static_dir = _guard_path(arguments.static_dir or (
            pathlib.Path(__file__).resolve().parents[2] / 'frontend' / 'dist'))
    except PathDeniedError:
        parser.error('보안 정책에 의해 접근이 거부되었습니다. 경로를 수동 확인하세요.')
    except (OSError, ValueError):
        parser.error('앱 데이터/정적 파일 경로를 확인할 수 없습니다.')
    root = None
    picker = dialogs.UnavailablePicker()
    if not arguments.no_dialogs:
        try:
            root = tkinter.Tk()
            root.withdraw()
            picker = dialogs.TkDialogBroker(root)
        except tkinter.TclError:
            if root is not None:
                try:
                    root.destroy()
                except tkinter.TclError:
                    pass  # Tk 초기화가 이미 실패한 경우 추가 자원이 없다.
                root = None
            print('네이티브 파일 선택기를 사용할 수 없습니다.')

    server = None
    service = None
    worker = None
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(('127.0.0.1', arguments.port))
        listener.listen(128)
        port = listener.getsockname()[1]
        origin = f'http://127.0.0.1:{port}'
        try:
            service = core.ConfigService(data_dir, schema=schema)

            def shutdown() -> None:
                server.should_exit = True

            app = api.create_app(service, origin, picker, static_dir, shutdown)
            server = uvicorn.Server(uvicorn.Config(
                app, host='127.0.0.1', port=port, access_log=False,
                log_level='warning', proxy_headers=False,
            ))
            worker = threading.Thread(
                target=server.run, kwargs={'sockets': [listener]},
                name='internal-http', daemon=True,
            )
            worker.start()
            deadline = time.monotonic() + 10
            while not server.started:
                if not worker.is_alive() or time.monotonic() > deadline:
                    raise RuntimeError('로컬 서버 기동에 실패했습니다.')
                time.sleep(0.02)
            print(f'로컬 서버 준비됨: {origin}', flush=True)
            if schema is None:
                print('스키마 미검증: 저장이 차단됩니다.', flush=True)
            if not arguments.no_browser:
                webbrowser.open(
                    f'{origin}/?bootstrap={app.state.security.bootstrap_token}')
            if root is not None:
                def poll_server() -> None:
                    if not worker.is_alive() or server.should_exit:
                        root.quit()
                    else:
                        root.after(100, poll_server)

                root.after(100, poll_server)
                root.mainloop()
            else:
                while worker.is_alive():
                    worker.join(timeout=0.25)
        except KeyboardInterrupt:
            pass
        finally:
            if server is not None:
                server.should_exit = True
            if root is not None:
                picker.close()
                root.destroy()
            if worker is not None:
                worker.join(timeout=10)
            if service is not None:
                service.close()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
