import json
import os
import pathlib
import queue
import subprocess
import sys
import tempfile
import threading
import time
import unittest

import httpx


class StaticNetworkTest(unittest.TestCase):

    def test_built_index_js_css_are_served_then_shutdown_exits(self):
        tests = pathlib.Path(__file__).resolve().parent
        workspace = tests.parents[1]
        static_dir = workspace / 'src' / 'frontend' / 'dist'
        assets = list((static_dir / 'assets').glob('*'))
        self.assertTrue((static_dir / 'index.html').is_file(),
                         '먼저 실제 frontend dist를 빌드해야 합니다.')
        self.assertTrue(any(path.suffix == '.js' for path in assets))
        self.assertTrue(any(path.suffix == '.css' for path in assets))
        with tempfile.TemporaryDirectory(dir=tests) as temporary:
            directory = pathlib.Path(temporary)
            original = directory / 'config.toml'
            canary = 'network-test-secret-canary'
            original.write_text(
                '# 시험 주석\nmodel = "network-before"\n'
                f'api_key = "{canary}"\n', encoding='utf-8', newline='\n')
            original_bytes = original.read_bytes()
            environment = os.environ.copy()
            environment['PYTHONPATH'] = str(workspace / 'src' / 'backend')
            process = subprocess.Popen(
                [sys.executable, str(tests / 'static_server_fixture.py'),
                 str(directory / 'data'), str(static_dir)],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                encoding='utf-8', env=environment,
            )
            ready = queue.Queue()
            reader = threading.Thread(
                target=lambda: ready.put(process.stdout.readline()), daemon=True)
            reader.start()
            try:
                # 정보는 pipe 안에서만 소비한다. 토큰을 assertion/log에 넣지 않는다.
                details = json.loads(ready.get(timeout=15))
                origin = details['origin']
                with httpx.Client(base_url=origin, trust_env=False,
                                  timeout=2) as client:
                    deadline = time.monotonic() + 5
                    while True:
                        try:
                            bootstrap = client.post(
                                '/api/v1/session/bootstrap',
                                json={'token': details['token']},
                                headers={'Origin': origin})
                            break
                        except httpx.ConnectError:
                            if time.monotonic() >= deadline:
                                raise
                            time.sleep(0.02)
                    self.assertEqual(bootstrap.status_code, 200)
                    for path in [static_dir / 'index.html', *assets]:
                        route = ('/' if path.name == 'index.html' else
                                 '/' + path.relative_to(static_dir).as_posix())
                        try:
                            response = client.get(route)
                        except httpx.ReadTimeout:
                            self.fail(f'실제 Uvicorn 정적 GET {route} 시간 초과')
                        self.assertEqual(response.status_code, 200)
                        self.assertEqual(response.content, path.read_bytes())
                        self.assertEqual(response.headers['cache-control'],
                                         'no-store')
                    csrf = bootstrap.json()['data']['csrfToken']
                    headers = {'Origin': origin, 'X-CSRF-Token': csrf}

                    def checked(response):
                        self.assertEqual(response.status_code, 200)
                        self.assertFalse(canary in response.text,
                                         '응답에서 비밀 canary가 발견되었습니다.')
                        return response.json()['data']

                    selected = checked(client.post('/api/v1/dialogs/open',
                                                   json={}, headers=headers))
                    opened = checked(client.post('/api/v1/configs/open', json={
                        'selectionId': selected['selectionId']}, headers=headers))
                    route = '/api/v1/configs/' + opened['configId']
                    self.assertEqual(opened['values']['model'], 'network-before')
                    self.assertEqual(opened['values']['api_key'],
                                     {'redacted': True, 'unchanged': True})
                    reviewed = checked(client.post(route + '/preview', json={
                        'baseRevision': opened['revision'],
                        'operations': [{'op': 'set', 'path': ['model'],
                                        'value': 'network-after'}],
                    }, headers=headers))
                    self.assertEqual(original.read_bytes(), original_bytes)
                    save_body = {
                        'previewId': reviewed['previewId'],
                        'baseRevision': opened['revision'],
                        'idempotencyKey': 'network-save-once',
                    }
                    saved = checked(client.patch(route, json=save_body,
                                                 headers=headers))
                    repeated = checked(client.patch(route, json=save_body,
                                                    headers=headers))
                    self.assertEqual(repeated, saved)
                    reread = checked(client.get(route))
                    self.assertEqual(reread['revision'], saved['revision'])
                    self.assertEqual(reread['values']['model'], 'network-after')
                    backups = checked(client.get(route + '/backups'))['items']
                    self.assertEqual(len(backups), 1)
                    self.assertEqual(backups[0]['backupId'], saved['backupId'])
                    self.assertEqual(backups[0]['revision'], opened['revision'])
                    self.assertEqual(backups[0]['byteSize'], len(original_bytes))
                    after = original.read_text(encoding='utf-8')
                    self.assertIn('model = "network-after"', after)
                    self.assertTrue(canary in after,
                                    '명시적으로 수정하지 않은 비밀값이 손실되었습니다.')
                    self.assertIn('# 시험 주석', after)
                    stopped = client.post('/api/v1/session/shutdown', json={},
                                          headers=headers)
                    self.assertEqual(stopped.status_code, 200)
                self.assertEqual(process.wait(timeout=5), 0)
                logs = process.stdout.read() + process.stderr.read()
                self.assertFalse(details['token'] in logs,
                                 '시험 서버 로그에 세션 토큰이 발견되었습니다.')
                self.assertFalse(canary in logs,
                                 '시험 서버 로그에 비밀 canary가 발견되었습니다.')
            finally:
                # 이 테스트에서 시작한 Popen 핸들만 정리한다.
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=5)
                process.stdout.close()
                process.stderr.close()
