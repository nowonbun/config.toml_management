import unittest

from control_center import api
from control_center import security


class ReceiveProtocolTest(unittest.IsolatedAsyncioTestCase):

    async def test_mutation_combined_body_is_replayed_once_then_disconnect(self):
        source = iter([
            {'type': 'http.request', 'body': b'ab', 'more_body': True},
            {'type': 'http.request', 'body': b'cd', 'more_body': False},
            {'type': 'http.disconnect'},
        ])
        await self._verify('POST', source, [
            {'type': 'http.request', 'body': b'abcd', 'more_body': False},
            {'type': 'http.disconnect'},
        ], 3)

    async def test_get_preserves_original_receive_stream(self):
        events = [
            {'type': 'http.request', 'body': b'', 'more_body': False},
            {'type': 'http.disconnect'},
        ]
        await self._verify('GET', iter(events), events, 2)

    async def _verify(self, method, source, expected, expected_source_calls):
        origin = 'http://127.0.0.1:8123'
        scope = {
            'type': 'http', 'method': method, 'scheme': 'http',
            'path': '/api/v1/session/bootstrap', 'query_string': b'',
            'headers': [(b'host', b'127.0.0.1:8123'),
                        (b'origin', origin.encode('ascii'))],
        }
        source_calls = 0
        observed = []

        async def receive():
            nonlocal source_calls
            source_calls += 1
            return next(source)

        async def downstream(unused_scope, downstream_receive, unused_send):
            del unused_scope, unused_send
            observed.append(await downstream_receive())
            observed.append(await downstream_receive())

        async def send(unused_event):
            del unused_event

        boundary = api.BrowserBoundary(downstream, security.SecurityState(origin))
        await boundary(scope, receive, send)
        self.assertEqual(observed, expected)
        self.assertEqual(source_calls, expected_source_calls)
