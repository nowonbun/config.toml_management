import pathlib
import threading
import unittest
from unittest import mock

from control_center import dialogs


class _Root:

    def after(self, delay, callback):
        del delay, callback
        return 'scheduled'

    def after_cancel(self, scheduled):
        del scheduled


class DialogBrokerTest(unittest.TestCase):

    def test_worker_request_is_executed_only_on_main_thread(self):
        root = _Root()
        broker = dialogs.TkDialogBroker(root)
        ready = threading.Event()
        result = []
        original_put = broker._requests.put

        def enqueue(future):
            original_put(future)
            ready.set()

        def native_choose(**kwargs):
            del kwargs
            self.assertIs(threading.current_thread(), threading.main_thread())
            return 'C:/selected/config.toml'

        with (mock.patch.object(broker._requests, 'put', side_effect=enqueue),
              mock.patch.object(dialogs.filedialog, 'askopenfilename',
                                side_effect=native_choose)):
            worker = threading.Thread(target=lambda: result.append(
                broker.choose_file()))
            worker.start()
            self.assertTrue(ready.wait(timeout=2))
            broker._drain()
            worker.join(timeout=2)
            self.assertFalse(worker.is_alive())
        broker.close()
        self.assertEqual(result, [pathlib.Path('C:/selected/config.toml')])

    def test_broker_cannot_be_created_on_worker_thread(self):
        errors = []

        def create():
            try:
                dialogs.TkDialogBroker(_Root())
            except RuntimeError as error:
                errors.append(error)

        worker = threading.Thread(target=create)
        worker.start()
        worker.join(timeout=2)
        self.assertEqual(len(errors), 1)
