import pathlib
import tempfile
import time
from unittest import mock

from fastapi import testclient

from control_center import api, core


class Picker:
    def __init__(self, path):
        self.path = path

    def choose_file(self):
        return self.path

    def choose_directory(self):
        return self.path


def test_skills_api_selection_catalog_and_file_are_read_only():
    with tempfile.TemporaryDirectory(dir=pathlib.Path(__file__).parent) as temp:
        _api_test(pathlib.Path(temp))


def _api_test(tmp_path):
    root = tmp_path / '.agents'
    skill = root / 'skills' / 'reader'
    skill.mkdir(parents=True)
    (skill / 'SKILL.md').write_text(
        '---\nname: reader\ndescription: test skill\n---\n[ref](ref.md)\n',
        encoding='utf-8')
    (skill / 'ref.md').write_text('# Reference\n', encoding='utf-8')
    before = {p: p.read_bytes() for p in skill.iterdir()}
    config = tmp_path / 'config.toml'
    config.write_text('model="x"\n', encoding='utf-8')
    service = core.ConfigService(tmp_path / 'db', schema={'type': 'object'})
    app = api.create_app(service, 'http://127.0.0.1:8211', Picker(root))
    with testclient.TestClient(app, base_url='http://127.0.0.1:8211') as client:
        boot = client.post('/api/v1/session/bootstrap', json={
            'token': app.state.security.bootstrap_token,
        }, headers={'Origin': 'http://127.0.0.1:8211'}).json()['data']
        headers = {'Origin': 'http://127.0.0.1:8211',
                   'X-CSRF-Token': boot['csrfToken']}
        selected = client.post('/api/v1/dialogs/skills', json={},
                               headers=headers).json()['data']
        # Directory capabilities cannot be exchanged for file capabilities.
        assert client.post('/api/v1/configs/open', json={
            'selectionId': selected['selectionId'],
        }, headers=headers).status_code == 403
        file_selection = client.post('/api/v1/dialogs/open', json={},
                                     headers=headers).json()['data']
        assert client.post('/api/v1/skills/open', json={
            'selectionId': file_selection['selectionId'],
        }, headers=headers).status_code == 403
        opened = client.post('/api/v1/skills/open', json={
            'selectionId': selected['selectionId'],
        }, headers=headers)
        assert opened.status_code == 200, opened.text
        data = opened.json()['data']
        assert data['skills'][0]['name'] == 'reader'
        file = client.get('/api/v1/skills/' + data['rootId'] + '/files/' +
                          data['skills'][0]['entryFileId'])
        assert file.status_code == 200, file.text
        assert file.json()['data']['references'][0]['status'] == 'resolved'
        assert client.get('/api/v1/skills/' + data['rootId']).status_code == 200
        assert client.post('/api/v1/skills/open', json={
            'selectionId': selected['selectionId'],
        }, headers=headers).status_code == 403
        expired = client.post('/api/v1/dialogs/skills', json={},
                              headers=headers).json()['data']
        expired_at = time.monotonic() + 301
        with mock.patch('control_center.api.time.monotonic', return_value=expired_at):
            assert client.post('/api/v1/skills/open', json={
                'selectionId': expired['selectionId'],
            }, headers=headers).status_code == 403
    service.close()
    assert {p: p.read_bytes() for p in skill.iterdir()} == before
