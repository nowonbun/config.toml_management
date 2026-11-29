"""실제 HTTP 응답을 프런트엔드 계약 회귀용 fixture로 기록한다."""

import json
import pathlib
import tempfile

from fastapi import testclient

from control_center import api
from control_center import core


class _Picker:

    def __init__(self, path: pathlib.Path):
        self._path = path

    def choose_file(self) -> pathlib.Path:
        return self._path


def main() -> None:
    """시험 파일만 사용하며 인증 비밀은 fixture에 기록하지 않는다."""
    target = pathlib.Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory(dir=target) as temporary:
        directory = pathlib.Path(temporary)
        path = directory / 'config.toml'
        path.write_text('model = "fixture-before"\n', encoding='utf-8')
        service = core.ConfigService(directory / 'data', schema={
            'type': 'object', 'properties': {
                'model': {'type': 'string'},
                'choice': {'type': 'string', 'enum': ['a', 'b']},
                'items': {'type': 'array', 'items': {'type': 'string'}},
                'mapping': {'type': 'object', 'additionalProperties': {
                    'type': 'boolean'}},
                'booleanSchema': True,
            },
        })
        origin = 'http://127.0.0.1:8123'
        app = api.create_app(service, origin, _Picker(path))
        with testclient.TestClient(app, base_url=origin) as client:
            bootstrap = client.post('/api/v1/session/bootstrap',
                                    json={'token': app.state.security.bootstrap_token},
                                    headers={'Origin': origin}).json()['data']
            headers = {'Origin': origin,
                       'X-CSRF-Token': bootstrap['csrfToken']}
            selection = client.post('/api/v1/dialogs/open', json={},
                                    headers=headers).json()['data']
            opened = client.post('/api/v1/configs/open', json={
                'selectionId': selection['selectionId']}, headers=headers).json()
            route = '/api/v1/configs/' + opened['data']['configId']
            preview = client.post(route + '/preview', json={
                'baseRevision': opened['data']['revision'],
                'operations': [{'op': 'set', 'path': ['model'],
                                'value': 'fixture-after'}],
            }, headers=headers).json()
            saved = client.patch(route, json={
                'previewId': preview['data']['previewId'],
                'baseRevision': opened['data']['revision'],
                'idempotencyKey': 'fixture-save',
            }, headers=headers).json()
            backups = client.get(route + '/backups').json()
            result = {'config': opened, 'preview': preview,
                      'saved': saved, 'backups': backups}
    serialized = json.dumps(result, ensure_ascii=False, indent=2) + '\n'
    destination = target / 'api-responses.json'
    destination.write_text(serialized, encoding='utf-8', newline='\n')
    if destination.read_bytes().decode('utf-8') != serialized:
        raise RuntimeError('UTF-8 fixture 검증에 실패했습니다.')
    print(destination)


if __name__ == '__main__':
    main()
