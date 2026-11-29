"""loopback 브라우저 전용 HTTP 어댑터."""

from collections.abc import Callable
import contextlib
import pathlib
import platform
import secrets
import threading
import time
from typing import Any
import uuid

import fastapi
from fastapi import exceptions
from fastapi import responses
import pydantic
from starlette import exceptions as starlette_exceptions
from starlette import requests
from starlette import staticfiles

from control_center import core
from control_center import dialogs
from control_center import security
from control_center import skills


_PREFIX = '/api/v1'
_MAX_BODY = 1024 * 1024
_HEADERS = {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': (
        "default-src 'self'; script-src 'self'; style-src 'self'; "
        "img-src 'self' data:; connect-src 'self'; object-src 'none'; "
        "base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    ),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
}


class _Body(pydantic.BaseModel):
    """문서화되지 않은 클라이언트 입력을 차단한다."""

    model_config = pydantic.ConfigDict(extra='forbid', strict=True)


class BootstrapBody(_Body):
    """일회 부트스트랩 요청."""

    token: str = pydantic.Field(min_length=1, max_length=128)


class OpenBody(_Body):
    """네이티브 선택 결과만 참조하는 요청."""

    selectionId: str = pydantic.Field(min_length=1, max_length=128)


class SkillsRootBody(_Body):
    selectionId: str = pydantic.Field(min_length=1, max_length=128)


class PreviewBody(_Body):
    """검토할 revision과 segment 기반 패치."""

    baseRevision: str = pydantic.Field(min_length=1, max_length=128)
    operations: list[dict[str, Any]] = pydantic.Field(max_length=1000)


class SaveBody(_Body):
    """서버에 보관된 검토 결과를 확정하는 요청."""

    previewId: str = pydantic.Field(min_length=1, max_length=128)
    baseRevision: str = pydantic.Field(min_length=1, max_length=128)
    idempotencyKey: str = pydantic.Field(min_length=1, max_length=128)


def _success(request: requests.Request, data: Any) -> responses.JSONResponse:
    return responses.JSONResponse({
        'data': data, 'requestId': request.state.request_id,
    })


def _failure(request_id: str, status: int, code: str,
             message: str, field_errors: list | None = None
             ) -> responses.JSONResponse:
    return responses.JSONResponse({
        'error': {'code': code, 'message': message,
                  'fieldErrors': field_errors or []},
        'requestId': request_id,
    }, status_code=status, headers=_HEADERS)


class BrowserBoundary:
    """정확한 Host/Origin, 세션, CSRF와 요청 크기를 검증하는 ASGI 경계."""

    def __init__(self, app: Any, security_state: security.SecurityState):
        self._app = app
        self._security = security_state

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope['type'] != 'http':
            await self._app(scope, receive, send)
            return
        request = requests.Request(scope)
        request_id = str(uuid.uuid4())
        scope.setdefault('state', {})['request_id'] = request_id
        code, status = self._check(request)
        if code:
            await _failure(request_id, status, code,
                           '로컬 브라우저 요청이 거부되었습니다.')(
                               scope, receive, send)
            return
        body = bytearray()
        if request.method not in ('GET', 'HEAD'):
            while True:
                event = await receive()
                if event['type'] == 'http.disconnect':
                    return
                body.extend(event.get('body', b''))
                if len(body) > _MAX_BODY:
                    await _failure(request_id, 413, 'REQUEST_TOO_LARGE',
                                   '요청 크기 제한을 초과했습니다.')(
                                       scope, receive, send)
                    return
                if not event.get('more_body', False):
                    break

        replayed = False

        async def replay() -> dict:
            nonlocal replayed
            if not replayed:
                replayed = True
                return {'type': 'http.request', 'body': bytes(body),
                        'more_body': False}
            # 이후에는 원래 수신자를 기다려 disconnect와 backpressure를 보존한다.
            return await receive()

        async def protected_send(event: dict) -> None:
            if event['type'] == 'http.response.start':
                headers = list(event.get('headers', []))
                for name, value in _HEADERS.items():
                    key = name.lower().encode('ascii')
                    headers = [(k, v) for k, v in headers if k != key]
                    headers.append((key, value.encode('ascii')))
                event['headers'] = headers
            await send(event)

        downstream_receive = (receive if request.method in ('GET', 'HEAD')
                              else replay)
        await self._app(scope, downstream_receive, protected_send)

    def _check(self, request: requests.Request) -> tuple[str, int]:
        if request.headers.get('host') != self._security.host:
            return 'HOST_DENIED', 403
        origin = request.headers.get('origin')
        if origin is not None and not self._security.valid_origin(origin):
            return 'ORIGIN_DENIED', 403
        if not request.url.path.startswith('/api/'):
            return '', 200
        mutation = request.method not in ('GET', 'HEAD')
        if mutation and not self._security.valid_origin(origin):
            return 'ORIGIN_DENIED', 403
        if request.url.path == _PREFIX + '/session/bootstrap':
            return '', 200
        session_id = request.cookies.get('cc_session')
        session = self._security.session(session_id)
        if session is None:
            return 'SESSION_REQUIRED', 401
        if mutation and not secrets.compare_digest(
                request.headers.get('x-csrf-token', ''), session.csrf_token):
            return 'CSRF_DENIED', 403
        request.scope['state']['session_id'] = session_id
        return '', 200


def create_app(
    service: core.ConfigService,
    origin: str,
    picker: dialogs.Picker | None = None,
    static_dir: pathlib.Path | None = None,
    shutdown: Callable[[], None] | None = None,
) -> fastapi.FastAPI:
    """서비스와 네이티브 선택기를 연결한 내부 앱을 생성한다."""
    security_state = security.SecurityState(origin)
    picker = picker if picker is not None else dialogs.UnavailablePicker()
    selections: dict[str, tuple[str, pathlib.Path, float]] = {}
    directory_selections: dict[str, tuple[str, pathlib.Path, float]] = {}
    selection_lock = threading.Lock()
    skills_service = skills.SkillsService()

    @contextlib.asynccontextmanager
    async def lifespan(unused_app: fastapi.FastAPI):
        del unused_app
        yield
        security_state.clear()
        with selection_lock:
            selections.clear()
            directory_selections.clear()
        skills_service.clear()
        service.close()

    app = fastapi.FastAPI(docs_url=None, redoc_url=None,
                          openapi_url=None, lifespan=lifespan)
    app.state.security = security_state
    app.add_middleware(BrowserBoundary, security_state=security_state)

    @app.exception_handler(core.ServiceError)
    async def service_error(request: requests.Request, error: core.ServiceError):
        return _failure(request.state.request_id, error.status, error.code,
                        error.message, error.field_errors)

    @app.exception_handler(exceptions.RequestValidationError)
    async def validation_error(request: requests.Request,
                               error: exceptions.RequestValidationError):
        del error  # 원래 입력값을 오류 응답에 반사하지 않는다.
        return _failure(request.state.request_id, 422, 'INVALID_REQUEST',
                        '요청 형식이 올바르지 않습니다.')

    @app.exception_handler(starlette_exceptions.HTTPException)
    async def http_error(request: requests.Request,
                         error: starlette_exceptions.HTTPException):
        return _failure(request.state.request_id, error.status_code,
                        'NOT_FOUND' if error.status_code == 404 else 'HTTP_ERROR',
                        '요청을 처리할 수 없습니다.')

    @app.exception_handler(Exception)
    async def unexpected_error(request: requests.Request, error: Exception):
        del error  # 어댑터 격리 경계: 경로, 설정값과 스택을 응답하지 않는다.
        return _failure(request.state.request_id, 500, 'INTERNAL_ERROR',
                        '내부 처리에 실패했습니다.')

    @app.post(_PREFIX + '/session/bootstrap')
    def bootstrap(request: requests.Request, body: BootstrapBody):
        result = security_state.exchange(body.token)
        if result is None:
            return _failure(request.state.request_id, 403, 'BOOTSTRAP_DENIED',
                            '부트스트랩 토큰이 만료되었거나 유효하지 않습니다.')
        session_id, csrf_token = result
        response = _success(request, {'csrfToken': csrf_token})
        response.set_cookie('cc_session', session_id, httponly=True,
                            samesite='strict', max_age=3600, path='/api/v1')
        return response

    @app.get(_PREFIX + '/environment')
    def environment(request: requests.Request):
        return _success(request, {
            'os': platform.system(), 'internalOnly': True, 'mcpEnabled': False,
            'capabilities': {'skillsExplorer': True, 'mcpEditor': service.schema is not None,
                             'mcpBridge': False},
            'schemaStatus': ('LOCAL_SCHEMA' if service.schema is not None
                             else 'UNVERIFIED'),
            'limitations': ['create', 'recent', 'restore', 'mcpBridge'],
        })

    @app.get(_PREFIX + '/session')
    def resume_session(request: requests.Request):
        session = security_state.session(request.state.session_id)
        if session is None:
            return _failure(request.state.request_id, 401, 'SESSION_REQUIRED',
                            '유효한 로컬 세션이 필요합니다.')
        return _success(request, {'active': True,
                                  'csrfToken': session.csrf_token})

    @app.post(_PREFIX + '/dialogs/open')
    def choose(request: requests.Request, body: _Body):
        del body
        try:
            path = picker.choose_file()
        except dialogs.DialogError:
            return _failure(request.state.request_id, 503, 'DIALOG_UNAVAILABLE',
                            '네이티브 파일 선택을 완료할 수 없습니다.')
        if path is None:
            return _success(request, {'status': 'cancelled'})
        selection_id = secrets.token_urlsafe(32)
        with selection_lock:
            now = time.monotonic()
            expired = [key for key, value in selections.items()
                       if value[2] < now]
            for key in expired:
                del selections[key]
            selections[selection_id] = (request.state.session_id, path, now + 300)
        return _success(request, {'status': 'selected',
                                  'selectionId': selection_id})

    @app.post(_PREFIX + '/dialogs/skills')
    def choose_skills(request: requests.Request, body: _Body):
        del body
        try:
            path = picker.choose_directory()
        except (dialogs.DialogError, AttributeError):
            return _failure(request.state.request_id, 503, 'DIALOG_UNAVAILABLE',
                            '네이티브 폴더 선택을 완료할 수 없습니다.')
        if path is None:
            return _success(request, {'status': 'cancelled'})
        selection_id = secrets.token_urlsafe(32)
        with selection_lock:
            now = time.monotonic()
            expired = [key for key, value in directory_selections.items()
                       if value[2] < now]
            for key in expired:
                del directory_selections[key]
            directory_selections[selection_id] = (
                request.state.session_id, path, now + 300)
        return _success(request, {'status': 'selected', 'selectionId': selection_id})

    @app.post(_PREFIX + '/skills/open')
    def open_skills(request: requests.Request, body: SkillsRootBody):
        with selection_lock:
            selected = directory_selections.get(body.selectionId)
            if (selected is None or selected[0] != request.state.session_id
                    or selected[2] < time.monotonic()):
                return _failure(request.state.request_id, 403,
                                'SELECTION_DENIED', '선택 ID가 유효하지 않습니다.')
            del directory_selections[body.selectionId]
        try:
            data = skills_service.open_root(selected[1], request.state.session_id)
        except skills.SkillsDenied:
            return _failure(request.state.request_id, 403, 'SKILLS_DENIED',
                            '보안 정책에 의해 접근이 거부되었습니다. 수동으로 확인해 주세요.')
        except skills.SkillsError:
            return _failure(request.state.request_id, 400, 'SKILLS_UNAVAILABLE',
                            '선택한 폴더를 읽을 수 없습니다.')
        return _success(request, data)

    @app.get(_PREFIX + '/skills/{root_id}')
    def get_skills(request: requests.Request, root_id: str):
        try:
            return _success(request, skills_service.catalog(
                root_id, request.state.session_id))
        except skills.SkillsDenied:
            return _failure(request.state.request_id, 403, 'SKILLS_DENIED',
                            '보안 정책에 의해 접근이 거부되었습니다. 수동으로 확인해 주세요.')
        except skills.SkillsError:
            return _failure(request.state.request_id, 404, 'SKILLS_NOT_FOUND',
                            '스킬 목록을 읽을 수 없습니다.')

    @app.get(_PREFIX + '/skills/{root_id}/files/{file_id}')
    def get_skill_file(request: requests.Request, root_id: str, file_id: str):
        try:
            return _success(request, skills_service.get_file(
                root_id, file_id, request.state.session_id))
        except skills.SkillsError:
            return _failure(request.state.request_id, 404, 'SKILL_FILE_NOT_FOUND',
                            '파일을 읽을 수 없습니다.')

    @app.post(_PREFIX + '/configs/open')
    def open_config(request: requests.Request, body: OpenBody):
        with selection_lock:
            selected = selections.get(body.selectionId)
            if (selected is None or selected[0] != request.state.session_id
                    or selected[2] < time.monotonic()):
                return _failure(request.state.request_id, 403,
                                'SELECTION_DENIED', '선택 ID가 유효하지 않습니다.')
            del selections[body.selectionId]
        return _success(request, service.open_config(
            selected[1], request.state.session_id))

    @app.get(_PREFIX + '/configs/{config_id}')
    def get_config(request: requests.Request, config_id: str):
        return _success(request, service.get_config(
            config_id, request.state.session_id))

    @app.post(_PREFIX + '/configs/{config_id}/preview')
    def preview(request: requests.Request, config_id: str, body: PreviewBody):
        return _success(request, service.preview(
            config_id, body.baseRevision, body.operations,
            request.state.session_id))

    @app.patch(_PREFIX + '/configs/{config_id}')
    def save(request: requests.Request, config_id: str, body: SaveBody):
        return _success(request, service.save(
            config_id, body.previewId, body.baseRevision,
            body.idempotencyKey, request.state.session_id))

    @app.get(_PREFIX + '/configs/{config_id}/backups')
    def backups(request: requests.Request, config_id: str):
        return _success(request, {'items': service.list_backups(
            config_id, request.state.session_id)})

    @app.post(_PREFIX + '/session/shutdown')
    def stop(request: requests.Request, background_tasks: fastapi.BackgroundTasks,
             body: _Body):
        del body
        if shutdown is None:
            return _failure(request.state.request_id, 501, 'NOT_IMPLEMENTED',
                            '이 실행 방식에서는 종료를 지원하지 않습니다.')
        background_tasks.add_task(shutdown)
        return _success(request, {'status': 'stopping'})

    @app.api_route(_PREFIX + '/{remaining:path}',
                   methods=['GET', 'POST', 'PATCH', 'PUT', 'DELETE'])
    def unsupported(request: requests.Request, remaining: str):
        del remaining
        return _failure(request.state.request_id, 501, 'NOT_IMPLEMENTED',
                        '이번 구현 범위에서 지원하지 않는 기능입니다.')

    if static_dir is not None and static_dir.is_dir():
        app.mount('/', staticfiles.StaticFiles(directory=static_dir, html=True))
    else:
        @app.get('/')
        def missing_frontend(request: requests.Request):
            return _failure(request.state.request_id, 503, 'UI_NOT_BUILT',
                            '프런트엔드 빌드가 필요합니다.')
    return app
