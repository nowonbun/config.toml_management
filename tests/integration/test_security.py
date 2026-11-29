import unittest

from control_center import security


class SecurityStateTest(unittest.TestCase):

    def test_context_is_process_scoped_and_origin_is_exact(self):
        state = security.SecurityState('http://127.0.0.1:8123')
        self.assertTrue(state.context_id)
        self.assertFalse(hasattr(state, 'bootstrap_token'))
        self.assertFalse(hasattr(state, 'exchange'))
        self.assertFalse(hasattr(state, 'session'))

    def test_origin_requires_exact_scheme_host_and_port(self):
        state = security.SecurityState('http://127.0.0.1:8123')
        for origin in (None, 'null', 'http://evil.test',
                       'http://127.0.0.1:8124',
                       'http://127.0.0.1:8123.evil.test'):
            with self.subTest(origin=origin):
                self.assertFalse(state.valid_origin(origin))
        self.assertTrue(state.valid_origin(state.origin))

    def test_context_is_replaced_on_clear(self):
        state = security.SecurityState('http://127.0.0.1:8123')
        other_state = security.SecurityState('http://127.0.0.1:8123')
        self.assertNotEqual(state.context_id, other_state.context_id)
        state.clear()
        self.assertEqual(state.context_id, '')
