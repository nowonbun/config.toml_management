import pathlib
import tempfile
import unittest
import urllib.parse
from unittest import mock

import httpx

from control_center import __main__ as launcher


class LauncherBoundaryTest(unittest.TestCase):

    def test_real_loopback_startup_without_auth_shutdown(self):
        with tempfile.TemporaryDirectory(
                dir=pathlib.Path(__file__).parent) as temporary:
            directory = pathlib.Path(temporary)

            def visit(url):
                parsed = urllib.parse.urlsplit(url)
                origin = f'{parsed.scheme}://{parsed.netloc}'
                self.assertEqual(parsed.hostname, '127.0.0.1')
                self.assertNotEqual(parsed.port, 0)
                self.assertEqual(parsed.path, '/')
                self.assertEqual(parsed.query, '')
                self.assertEqual(parsed.fragment, '')
                with httpx.Client(base_url=origin, trust_env=False) as client:
                    environment = client.get('/api/v1/environment')
                    self.assertEqual(environment.status_code, 200)
                    stopped = client.post('/api/v1/app/shutdown', json={},
                                          headers={'Origin': origin})
                    self.assertEqual(stopped.status_code, 200)
                return True

            with mock.patch.object(launcher.webbrowser, 'open',
                                   side_effect=visit) as browser:
                result = launcher.main([
                    '--data-dir', str(directory / 'data'), '--no-dialogs',
                ])
            self.assertEqual(result, 0)
            browser.assert_called_once()

    def test_lexical_forbidden_path_is_denied_before_resolve_or_stat(self):
        with (mock.patch.object(pathlib.Path, 'resolve') as resolve,
              mock.patch.object(pathlib.Path, 'stat') as stat):
            with self.assertRaisesRegex(ValueError, '보안 정책'):
                launcher._guard_path('D:/work/allowed/../security/config.toml')
        resolve.assert_not_called()
        stat.assert_not_called()

    def test_schema_and_application_directories_share_guard(self):
        with mock.patch.object(launcher, '_guard_path',
                               side_effect=ValueError('denied')) as guard:
            with self.assertRaises(ValueError):
                launcher._schema('selected-schema.json')
        guard.assert_called_once_with('selected-schema.json')

    def test_help_does_not_start_server_or_dialog(self):
        with (mock.patch.object(launcher.uvicorn, 'Server') as server,
              mock.patch.object(launcher.tkinter, 'Tk') as tk):
            with self.assertRaises(SystemExit) as error:
                launcher.main(['--help'])
        self.assertEqual(error.exception.code, 0)
        server.assert_not_called()
        tk.assert_not_called()
