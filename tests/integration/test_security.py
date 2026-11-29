import unittest

from control_center import security


class SecurityStateTest(unittest.TestCase):

    def test_bootstrap_is_one_time_and_rejects_wrong_token(self):
        state = security.SecurityState('http://127.0.0.1:8123')
        token = state.bootstrap_token
        self.assertIsNone(state.exchange('incorrect'))
        self.assertIsNotNone(state.exchange(token))
        self.assertIsNone(state.exchange(token))

    def test_origin_requires_exact_scheme_host_and_port(self):
        state = security.SecurityState('http://127.0.0.1:8123')
        for origin in (None, 'null', 'http://evil.test',
                       'http://127.0.0.1:8124',
                       'http://127.0.0.1:8123.evil.test'):
            with self.subTest(origin=origin):
                self.assertFalse(state.valid_origin(origin))
        self.assertTrue(state.valid_origin(state.origin))
