# Codex Control Center — 현재 구현 상태

첫 번째 개발 단위에 탭 메모리 다중 대상 선택·전환·비교 UI를 추가한 개발 버전이다.
전체 설계 및 225개 ST의 완료본은 아니다. 실제 설정 파일을 열 수 있으므로,
저장 기능 사용 전에는 파일 경로와 변경 검토 결과를 확인한다.

## 구현 범위

*   Python 실행기와 loopback 내부 FastAPI, Vue 3·TypeScript·Pinia 및 자체 CSS.
*   네이티브 파일 선택 결과를 프로세스 내부 컨텍스트에 묶인 일회용 선택 ID로 전달한다.
    브라우저에서 임의 파일 경로를 전달하는 방식은 지원하지 않는다.
*   TOMLKit 기반 변경 검토·명시적 저장, 주석·미인식 키·점 포함 키 보존,
    revision 충돌 검사, 저장 전 원본 백업 및 같은 디렉터리 원자 교체.
*   SQLite 메타데이터/저널, 저장 멱등성, 교체 후 이력 실패 경고와 재기동 복구.
*   브라우저 로그인·부트스트랩 토큰·쿠키·CSRF 핸드셰이크 없이 loopback UI를
    제공한다. 정확한 Host/Origin 검사, 네이티브 선택 capability, 마스킹 및
    Windows 사용자 전용 백업 권한/원본 DACL 복사를 적용한다.
*   대시보드에서 사용자가 역할(Global/Project/선택 파일)을 지정하고 네이티브
  파일 선택기로 열 수 있다. 등록 대상 목록과 전환은 현재 브라우저 탭 메모리에만
  유지되며 앱 재시작 후 복원되지 않는다. 브라우저 경로 입력 API나 폴더 자동
  탐색은 제공하지 않는다. Global/Project 표시는 사용자가 지정한 역할이며,
  선택 경로를 기준으로 역할이 자동 판정되거나 검증된다는 뜻은 아니다.
*   비교 화면은 현재 열린 원본 스냅샷과 선택한 등록 대상을 다시 읽은 마스킹 값으로
  비교한다. 설정 계층 병합·상속 결과를 계산하지 않으며, 편집 중인 draft는 비교하지 않는다.
*   백업 이력은 ID, revision, 크기만 표시한다. 복원·수동 백업·삭제는 미구현이다.

### Skills Explorer와 MCP 범위 구분

Skills Explorer는 선택한 `.agents` 또는 프로젝트 폴더의 `skills` 하위를
읽기 전용으로 탐색한다. 네이티브 폴더 선택 결과만 프로세스 내부 컨텍스트에 묶인 일회용 ID로
전달하며, 제한된 깊이·항목 수·텍스트 크기로 `SKILL.md` 메타데이터와 실제
파일을 스캔한다. 파일 본문은 읽기 API로만 반환하고 Markdown의 명시적 상대
파일 참조만 확인한다. 스크립트 실행, 스킬 쓰기/삭제 API, 원격 리소스 조회는
제공하지 않는다. UNC/device 경로·심볼릭 링크/reparse 경계는 거부 또는
생략한다. 파일 교체 경쟁의 모든 OS별 실기 동작은 검증되지 않았다.

MCP 서버 설정 편집기는 config.toml의 외부 MCP 서버 항목을 로컬 스키마가
정의한 범위에서 편집·검토·저장하는 기능이다. 스키마가 없거나 서버 필드가
정의되지 않으면 해당 편집 가능 범위가 제한된다. 외부 MCP 서버에 연결하거나
명령을 실행하는 기능은 제공하지 않는다. 이 편집기는 앱 자체 stdio MCP
브리지와 별개이며, 자체 브리지의 연결·페어링·권한·실행 상태는 이 기능으로
구현되거나 검증되지 않는다.

실제 지원 동작은 소스와 자동 테스트에서 확인한다.
스키마가 없으면 읽기 전용이다. 로컬 스키마를 지정해도 공식 릴리스 대응 또는
공식 스키마 전체 매핑이 검증됐다는 의미는 아니다.

## 설치와 기동

Python 3.12 이상과 프런트엔드 패키지에 호환되는 Node.js가 필요하다.
이번 개발 환경에서 사용한 Python은 3.13.7, Node.js는 25.8.1이다.
Python 패키지는 사용자 요청에 따라 전역 Python 환경에 설치했다.
프런트엔드 의존성은 `src/frontend/node_modules`에 로컬 설치한다.
설치 중 전역 Starlette는 0.52.1에서 1.10.0으로 변경됐고 `pip check`는
통과했다. 이 검사가 전역 환경의 다른 프로그램 동작까지 보증하지는 않는다.

프로젝트 루트의 PowerShell에서 실행한다.

```powershell
python -m pip install -e "D:/work/config.toml_management/src[test]"
Set-Location -LiteralPath 'D:/work/config.toml_management/src/frontend'
npm ci --offline=false --cache .npm-cache --no-audit --no-fund
npm run build
codex-control-center
```

마지막 명령은 로컬 서버 준비 후 부트스트랩 토큰이나 로그인 절차 없이
`http://127.0.0.1:<port>/` 기본 브라우저를 연다. 실제 포트는 터미널에 표시된다.
`--no-browser`로 기동한 경우에도 표시된 주소를 브라우저에서 직접 열 수 있다.
기본 기동은 스키마 미지정 읽기 전용이다.
프로젝트가 editable 설치된 상태에서는 다른 폴더에서도 실행할 수 있다.

검토한 로컬 스키마를 명시하려면 다음 형식을 사용한다.
꺾쇠 부분은 실제로 존재하고 대상 Codex 버전에 대응하는 JSON 파일로 바꾼다.

```powershell
codex-control-center --schema '<검토한 로컬 JSON 스키마 절대 경로>'
```

`--data-dir`은 전용 시험 앱 데이터 폴더를 지정할 때 사용한다. 실사용 홈이나
다른 파일이 들어 있는 일반 폴더를 지정하지 않는다. 기본값은 OS 사용자 데이터
위치의 `CodexControlCenter`다. `--port`는 loopback 포트만 선택하며 원격 바인딩
옵션은 없다. 브라우저 인증은 없으며, `--no-dialogs`에서는 네이티브 선택을
사용할 수 없다. 브라우저에서 임의 경로를 API로 전달해 선택창을 우회할 수 없다.

### 로컬 API 보안 모델

서버는 loopback에만 바인딩하며 실행 중인 앱의 정확한 Host와 Origin을 검사한다.
외부 웹 페이지의 교차 출처 변경 요청은 Origin 검사로 거부되고 CORS는 제공하지
않는다. 다만 **같은 PC의 다른 프로그램은 앱 API에 직접 요청할 수 있고,
Host·Origin 헤더도 위조할 수 있다.** 로그인·쿠키 인증 및 CSRF 토큰 검사가 없으므로 이 앱은
같은 PC의 적대적 프로세스로부터 API를 격리하지 않는다. 네이티브 선택 ID,
변경 검토와 백업 절차는 경계·실수 방지 흐름이며 로컬 프로그램 인증을 대신하지
않는다.

서버 내부 컨텍스트 ID는 선택된 파일·작업 대상의 프로세스 내부 소유권 범위를
구분하며 브라우저 로그인 자격 증명이 아니다. 대시보드의 여러 파일 등록 목록은
서버 컨텍스트와 다른 **현재 브라우저 탭 메모리**다.

## 테스트 실행

백엔드 테스트는 전용 임시 설정과 DB만 사용한다. 실제 정적 UI 네트워크 회귀
테스트가 포함되므로 최초 백엔드 전체 실행 전에 `npm run build`를 완료해야 한다.

```powershell
Set-Location -LiteralPath 'D:/work/config.toml_management'
python -m pytest -c src/pyproject.toml
Set-Location -LiteralPath 'D:/work/config.toml_management/src/frontend'
npm test
npm run typecheck
npm run build
```

Windows ACL 테스트는 파일 소유자의 DACL 수정 권한이 필요하다. Codex 제한
샌드박스에서 WRITE_DAC이 거부될 때의 실행 실패와 앱 자체의 실패를 구분한다.
실제 앱은 관리자 권한을 요구하지 않으며, 파일 보호에 실패하면 저장을 우회하지 않는다.

테스트는 단위/서비스·HTTP 통합/프런트엔드 동작 검증이다. 일부 HTTP 시험은
실제 loopback 서버를 기동하고 Host/Origin 경계·선택 capability·서버 종료를
확인한다. 시험용 picker나
브라우저 callback을 사용한 검증을 실제 OS 파일 대화상자·브라우저 E2E 통과로
간주하지 않는다. 기존 ST 명세의 미실행 상태도 일괄 통과로 바꾸지 않았다.

## 이전 1차 기준 자동 검증 결과 (인증 제거 전 이력)

아래는 세션 대상 대시보드·비교 UI 추가 전의 2026-11-29 1차 기준 결과다.
현재 인증 제거 변경을 포함한 최신 총괄 검증 수치가 아니다. 이전 소스 상태의
역사적 결과로 보존하며, 이번 변경의 최종 검증 결과를 대신하지 않는다.
반복 실행을 별도 케이스로 세지 않는다.

| 검사 | 결과 |
| --- | --- |
| 백엔드 전체 pytest (이전 1차 기준) | 45개 통과, 추가 subtest 18개 통과 |
| 프런트엔드 Vitest (이전 1차 기준) | 5개 파일, 21개 테스트 통과 |
| Vue SFC 타입 검사 및 Vite 빌드 | 통과 |
| 최종 빌드의 실제 HTTP 전체 흐름 | 1개 통과, 백엔드 45개에 포함된 테스트 재실행 |
| 작성 텍스트 UTF-8·구문·문서 링크 | 42개 파일 검사 통과 |
| 기존 ST 명세 ID | 225개 고유 ID 유지, 실행 통과로 전환하지 않음 |
| 전역 Python 의존성 | pip check 통과 |

백엔드 테스트에는 Starlette TestClient의 httpx 지원 폐기 예정 경고가 있다.
프런트엔드에는 Node의 localstorage-file 옵션 경고가 있다. 테스트 실패는 아니지만
시험 도구 호환성 정리는 후속 항목이다. 앱이 브라우저 저장소에 비밀을 저장한다는
의미로 해석하지 않는다.

실제 브라우저 확인은 제어 도구의 CDP 초기화 시간 초과로 완료하지 못했다.
브라우저 렌더링·키보드·OS 네이티브 선택창 실기 결과는 **검증되지 않음**이다.
시험용 loopback 서버와 임시 데이터는 종료·정리했다.

## TDD 및 리뷰 기록

아래 부트스트랩·세션 재개 기록은 브라우저 인증 제거 전의 구현 이력이다.
현재 동작이나 인증 계약으로 해석하지 않는다.

*   Core: 미구현 `open_config`의 반환값 assertion 실패를 먼저 확인하고 구현했다.
    의존성 누락 및 샌드박스 파일 권한 오류는 RED 증거에서 제외했다.
*   내부 API: 미구현 엔드포인트 HTTP 상태 실패 및 세션 재개
    `501 != 200` 실패는 인증 제거 전 구현 이력이다. 현재 로그인·세션 재개 계약은 없다.
*   프런트엔드: dirty 상태, 중복 변경, 비밀 marker, 검토·저장 동작의
    assertion 실패를 먼저 확인했다.
*   총괄 리뷰: `descriptors` 필드와 만료 시각 타입의 소비자/제공자 불일치,
    당시 새로고침 세션 재개, 실제 표시 경로, DB 장애 매핑, 비정상 패치,
    Windows DACL 및 임시 파일 쓰기 전 권한 설정을 수정 요청했다.
*   실제 HTTP 통합: 정적 화면 요청의 시간 초과를 재현했다. ASGI 요청 이벤트를
    무한 재생하던 처리를 수정하고, index·JS·CSS 제공부터 파일 열기·검토·저장·
    재읽기·백업·멱등 재요청·서버 종료까지 같은 실제 loopback 서버에서 확인한다.

관련 근거는 아래 소스·테스트와 실행 로그다.

*   [Core 서비스](D:/work/config.toml_management/src/backend/control_center/core.py)
*   [파일·저널 저장소](D:/work/config.toml_management/src/backend/control_center/storage.py)
*   [내부 API](D:/work/config.toml_management/src/backend/control_center/api.py)
*   [Core 테스트](D:/work/config.toml_management/tests/unit/test_core.py)
*   [HTTP 통합 테스트](D:/work/config.toml_management/tests/integration/test_api.py)
*   [실행기 테스트](D:/work/config.toml_management/tests/integration/test_launcher.py)
*   [실제 HTTP 전체 흐름 테스트](D:/work/config.toml_management/tests/integration/test_static_network.py)
*   [실제 응답 계약 fixture](D:/work/config.toml_management/tests/integration/api-responses.json)
*   [프런트엔드 테스트 및 제한](D:/work/config.toml_management/src/frontend/README.md)
*   [전체 ST 명세 안내](D:/work/config.toml_management/tests/README.md)

## 미구현 및 출시 전 확인 항목

1.  공식 릴리스/스키마 대응표·전체 도달 경로/union 분기 매핑과 재귀 폼.
    현재 폼은 제한된 정적 속성을 대상으로 하며 복합 스키마를 임의 편집하지 않는다.
2.  설정 생성, 영속 최근 목록, 복원/백업 관리, 공식 모든 버전의 MCP 스키마
    전체 매핑, 앱 설정 및 스키마 업데이트. MCP 설정 편집은 로컬 스키마 기반
    범위만 지원하며, 자체 브리지와 외부 서버 연결 기능이 아니다. 현재 전역/프로젝트
    선택은 사용자가 역할을 지정해 네이티브 picker로 파일을 여는 기능이며,
    경로 검증 기반 자동 분류나 프로젝트 폴더 탐색은 아니다. 최근 대상은
    현재 브라우저 탭 메모리에만 존재한다. 등록 대상 비교는 마스킹된 원본 값 비교이며,
    상속·병합 결과 비교가 아니다. 백업 목록 조회와 자동 선백업은 전체 백업 관리와
    구분한다.
3.  자체 stdio MCP 서버의 페어링·권한·승인·감사 및 연결 상태 확인. 외부 MCP
    설정 편집기와 자체 브리지는 서로 다른 기능이며, 브리지 동작은 미구현이다.
4.  SQLAlchemy/Alembic 기반 전체 메타데이터 모델 및 migration/rollback.
    현재 SQLite 저널은 1차 구현이며 설계의 전체 테이블 계약이 아니다.
    개발 DB를 향후 정식 DB와 호환된다고 가정하지 않는다.
5.  Windows/macOS/Linux 실기·패키징, 네이티브 대화상자 전체 흐름,
    macOS ACL, 브라우저 E2E, 시각 회귀·접근성 및 기준 PC 성능 측정.
6.  파일 잠금을 따르지 않는 외부 프로세스와의 최종 검사/교체 경쟁은 완전히
    제거되지 않는다. 충돌 테스트 통과를 모든 OS 경합 제거의 증거로 해석하지 않는다.
7.  실제 브라우저 렌더링·키보드 조작과 native picker 실기는 이번 UI 추가분에 대해
    재검증되지 않았다. 자동 테스트 결과와 브라우저 실기 결과를 혼동하지 않는다.

원본 설계 문서와 ST 명세는 수정하지 않았다. 미지원 화면/엔드포인트는 지원되는
것처럼 표시하지 않으며, 다음 개발 단위도 실패 테스트부터 추가한다.
