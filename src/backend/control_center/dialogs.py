"""HTTP 작업자를 Tk 메인 스레드에 연결하는 네이티브 선택 브로커."""

import concurrent.futures
import pathlib
import queue
import threading
import tkinter
from tkinter import filedialog
from typing import Protocol


class DialogError(RuntimeError):
    """네이티브 선택기를 사용할 수 없는 상태."""


class Picker(Protocol):
    def choose_file(self) -> pathlib.Path | None: ...
    def choose_directory(self) -> pathlib.Path | None: ...


class UnavailablePicker:
    def choose_file(self) -> pathlib.Path | None:
        raise DialogError('네이티브 파일 선택기를 사용할 수 없습니다.')

    def choose_directory(self) -> pathlib.Path | None:
        raise DialogError('네이티브 폴더 선택기를 사용할 수 없습니다.')


class TkDialogBroker:
    """Tk 소유 스레드에서만 네이티브 다이얼로그를 실행한다."""

    def __init__(self, root: tkinter.Tk):
        if threading.current_thread() is not threading.main_thread():
            raise RuntimeError('Tk 브로커는 메인 스레드가 필요합니다.')
        self._root = root
        self._requests: queue.Queue[tuple[str, concurrent.futures.Future]] = queue.Queue()
        self._busy = threading.Lock()
        self._closed = threading.Event()
        self._active_future: concurrent.futures.Future | None = None
        self._after_id = root.after(50, self._drain)

    def choose_file(self) -> pathlib.Path | None:
        return self._choose('file')

    def choose_directory(self) -> pathlib.Path | None:
        return self._choose('directory')

    def _choose(self, kind: str) -> pathlib.Path | None:
        if self._closed.is_set():
            raise DialogError('파일 선택기가 종료되었습니다.')
        if not self._busy.acquire(blocking=False):
            raise DialogError('다른 파일 선택이 진행 중입니다.')
        future = concurrent.futures.Future()
        try:
            self._requests.put((kind, future))
            try:
                return future.result(timeout=300)
            except TimeoutError as error:
                future.cancel()
                raise DialogError('파일 선택 대기 시간이 초과되었습니다.') from error
        finally:
            self._busy.release()

    def _drain(self) -> None:
        if self._closed.is_set():
            return
        try:
            kind, future = self._requests.get_nowait()
        except queue.Empty:
            kind, future = '', None
        if future is not None and not future.cancelled():
            self._active_future = future
            try:
                if kind == 'directory':
                    selected = filedialog.askdirectory(
                        parent=self._root, title='스킬 폴더 선택', mustexist=True)
                else:
                    selected = filedialog.askopenfilename(
                        parent=self._root, title='config.toml 열기',
                        filetypes=[('TOML', '*.toml'), ('모든 파일', '*.*')])
            except tkinter.TclError:
                if not future.done():
                    future.set_exception(DialogError('파일 선택에 실패했습니다.'))
            else:
                if not future.done():
                    future.set_result(pathlib.Path(selected) if selected else None)
            finally:
                self._active_future = None
        if not self._closed.is_set():
            self._after_id = self._root.after(50, self._drain)

    def close(self) -> None:
        self._closed.set()
        self._root.after_cancel(self._after_id)
        if self._active_future is not None and not self._active_future.done():
            self._active_future.set_exception(DialogError('파일 선택기가 종료되었습니다.'))
        while True:
            try:
                _, future = self._requests.get_nowait()
            except queue.Empty:
                break
            if not future.done():
                future.set_exception(DialogError('파일 선택기가 종료되었습니다.'))
