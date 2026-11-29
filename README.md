# Codex Control Center

Codex의 `config.toml`을 로컬 웹 화면에서 편집하고, 변경 검토·백업을 거쳐 저장하는 도구입니다. 여러 프로젝트와 외부 MCP 서버 설정을 관리하고 Skills 문서를 읽기 전용으로 탐색합니다.

> 개발 버전입니다. 전체 설계의 모든 기능이 완료된 상태는 아닙니다. **스키마 없이 실행하면 설정 편집·저장은 읽기 전용**입니다. 편집하려면 대상 버전에 맞게 검토한 로컬 JSON Schema를 지정해야 합니다.

## 1. 사양

### 기술 구성

| 항목 | 사양 |
| --- | --- |
| 백엔드 | Python 3.12 이상, FastAPI, Uvicorn |
| 설정 처리 | TOMLKit, JSON Schema Draft 7 기반 검증 |
| 프런트엔드 | Vue 3, TypeScript, Pinia, Vite, 자체 CSS |
| 메타데이터·백업 | SQLite 저널, 사용자 앱 데이터 폴더의 보호된 백업 |
| 실행 방식 | Python 실행기 → `127.0.0.1` 서버 → 기본 브라우저 |
| 파일·폴더 선택 | Tkinter 기반 OS 네이티브 대화상자 |
| 프런트 빌드 조건 | Node.js 20.x는 20.19 이상, 또는 22.12 이상, npm |
| 최근 검증 환경 | Windows, Python 3.13.7, Node.js 25.8.1 |

의존성·실행 조건의 기준: [Python 패키지 설정](D:/work/config.toml_management/src/pyproject.toml), [프런트 패키지 설정](D:/work/config.toml_management/src/frontend/package.json), [실행기](D:/work/config.toml_management/src/backend/control_center/__main__.py). GUI 사용에는 Tkinter와 대화형 데스크톱 환경이 필요합니다.

### 지원 기능

| 기능 | 현재 동작 |
| --- | --- |
| 대시보드 | 전역 설정 카드, 여러 프로젝트 등록 목록, 편집 대상 전환·등록 해제 |
| 설정 편집 | 로컬 스키마 기반 검색·타입별 폼, 미설정과 `false`·`0`·빈 문자열 구분 |
| 검토·저장 | 서버 검증, 마스킹 diff, 명시적 저장, revision 충돌 검사, 저장 전 백업, 원자적 교체 |
| 외부 MCP 설정 | 서버 추가·이름 변경·복제·삭제, STDIO/HTTP 관련 필드·비밀 맵 편집, 공통 검토·저장 |
| 설정 비교 | 현재 열린 원본 스냅샷과 다른 등록 대상을 재조회한 원본의 마스킹 값 비교 |
| 백업 이력 | 현재 대상의 백업 ID·revision·크기 조회 |
| Skills Explorer | 폴더 선택·스캔·이름/설명 검색·파일 목록·문서/소스/참조 조회·새로고침 |

Global / Project는 **사용자가 지정한 분류**이며 실제 전역 경로나 프로젝트 소유권을 자동 판정하지 않습니다. 등록 목록은 현재 탭 메모리에만 존재하므로 새로고침하면 초기화됩니다. 등록 해제는 원본 파일 삭제가 아닙니다.

MCP 편집은 로컬 스키마가 허용하는 필드 범위에서 동작합니다. 이름 변경은 기존 비밀값을 유지하고 복제는 비밀 항목을 기본 제외합니다. 외부 서버 설정 편집과 앱 자체 stdio MCP 브리지는 서로 다른 기능이며 **자체 브리지는 미구현**입니다. 앱은 외부 MCP 서버·훅·스킬 스크립트를 실행하지 않습니다.

Skills는 읽기 전용이며 HTML 실행·원격 이미지 로딩·외부 리소스 조회를 하지 않습니다. 링크/reparse 경계와 크기를 검사합니다. 스캔 제한은 깊이 8, 파일 2,000개, 탐색 항목 10,000개, 텍스트 512 KiB, front matter 64 KiB입니다.

구현 근거: [설정 서비스](D:/work/config.toml_management/src/backend/control_center/core.py), [설정 화면](D:/work/config.toml_management/src/frontend/src/App.vue), [MCP 편집기](D:/work/config.toml_management/src/frontend/src/McpEditor.vue), [Skills 읽기 서비스](D:/work/config.toml_management/src/backend/control_center/skills.py).

## 2. 설치

Windows PowerShell 기준입니다. Python 패키지는 **명령을 실행하는 현재 Python 환경**에 설치되며, 프런트 의존성은 프로젝트 내부에 설치됩니다. 아래는 설치 안내이며 문서 수정 작업에서 설치 명령을 실행한 것은 아닙니다.

```powershell
Set-Location -LiteralPath 'D:\work\config.toml_management'
python -m pip install -e 'D:\work\config.toml_management\src[test]'

Set-Location -LiteralPath 'D:\work\config.toml_management\src\frontend'
npm ci --no-audit --no-fund
npm run build
```

`[test]`는 Python 테스트 의존성도 설치합니다. 최초 설치에는 패키지 다운로드가 필요합니다. 프런트 코드를 갱신한 뒤에는 `npm run build`로 실제 앱이 제공하는 정적 UI도 갱신합니다.

## 3. 실행

### 기본 실행 — 읽기 전용

```powershell
codex-control-center
```

서버 준비 후 기본 브라우저를 엽니다. 패키지를 설치했지만 실행 명령을 찾지 못한다면 모듈 방식으로 실행할 수 있습니다.

```powershell
python -m control_center
```

### 설정 편집·저장 활성화

```powershell
codex-control-center --schema '<검토한 로컬 JSON 스키마의 절대 경로>'
```

꺾쇠 부분은 실제 JSON 파일 경로로 바꿉니다. 스키마는 대상 Codex 버전과 지원 필드를 확인한 뒤 지정합니다. 스키마를 제공했다고 모든 공식 설정·참조·union 분기의 편집이 보장되지는 않으며, 해석하지 못하는 구조는 읽기 전용으로 남습니다.

### 실행 옵션

| 옵션 | 의미 |
| --- | --- |
| `--schema PATH` | 검토한 로컬 JSON Schema 지정 |
| `--port NUMBER` | loopback 포트, 기본값 `0`은 자동 할당 |
| `--data-dir PATH` | 앱 전용 데이터 폴더, 기본값은 OS 사용자 데이터 위치의 `CodexControlCenter` |
| `--static-dir PATH` | 기본 프런트 빌드 대신 제공할 정적 UI 폴더 |
| `--no-browser` | 기본 브라우저 자동 열기 생략 |
| `--no-dialogs` | 네이티브 선택창을 사용하지 않는 시험 모드 |

`--data-dir`에는 실사용 홈이나 다른 파일이 있는 일반 폴더 대신 앱 전용 폴더를 사용합니다. `--no-dialogs`에서는 파일·Skills 폴더 선택을 사용할 수 없으며 임의 경로 입력으로 우회하지 않습니다. 실행 터미널에서 `Ctrl+C`로 종료합니다.

### 로컬 API 보안 모델

앱은 브라우저 세션 로그인, 부트스트랩 URL 토큰, 쿠키 또는 CSRF 핸드셰이크 없이
기동합니다. 기본 브라우저에서 열리는 `http://127.0.0.1:<port>/` 주소로 바로
화면을 사용할 수 있습니다. 터미널에 표시된 실제 포트를 사용하면 브라우저에서
같은 주소를 직접 열 수도 있습니다.

서버는 loopback에만 바인딩하고 요청의 Host를 실행 중인 앱의 정확한 주소와
대조하며, 변경 요청과 Origin이 제공된 요청은 앱의 정확한 Origin으로 제한합니다.
CORS는 사용하지 않습니다. 이 경계는 원격 네트워크나 외부 웹 페이지의 접근을
제한하지만, **같은 PC의 다른 프로그램은 앱 API에 직접 요청할 수 있습니다.**
로컬 프로그램은 Host·Origin 헤더를 위조할 수 있으므로 이 API는 같은 PC의
적대적 프로세스로부터 사용자를 격리하지 않습니다. 네이티브 파일 선택 ID와
검토·백업 절차는 선택된 파일 경계와 실수 방지를 위한 흐름이지, 로컬 프로그램
인증을 대체하지 않습니다.

서버 내부 컨텍스트 ID는 파일 선택 및 작업 대상을 프로세스 내부에서 구분하는
값이며 브라우저 로그인 자격 증명이 아닙니다. 대시보드의 등록 파일 목록은
서버 컨텍스트와 별개인 **현재 브라우저 탭 메모리**에만 유지됩니다.

## 4. Usage: 사용 방법

### 프로젝트 등록과 대상 전환

1. 대시보드의 **전역 파일 선택** 또는 **프로젝트 등록**을 누릅니다.
2. OS 선택창에서 실제 `config.toml`을 선택합니다. 프로젝트는 폴더가 아니라 설정 파일을 등록합니다.
3. 여러 프로젝트를 반복 등록한 뒤 사이드바·상단 선택기 또는 목록의 **설정 열기**로 전환합니다.
4. 미저장 입력이 있으면 버리고 이동할지 확인합니다. 선택 취소·읽기 실패 시 현재 입력은 유지됩니다.
5. 목록에서만 제외하려면 **등록 해제**를 사용합니다.

### 설정 편집·검토·저장

1. **모든 설정**에서 키·설명을 검색하고 지원되는 타입별 폼을 수정합니다.
2. **변경 검토 →**에서 서버 검증 결과와 마스킹된 변경 내용을 확인합니다.
3. **백업 후 저장 확정**을 눌러야 원본에 반영됩니다. 단순 편집·화면 이동은 저장하지 않습니다.
4. **백업 및 복원**에서 자동 백업 메타데이터를 확인합니다. 현재 복원 기능은 제공하지 않습니다.

외부 변경이 감지되면 충돌로 저장을 거부합니다. 입력과 원본을 확인한 뒤 다시 읽어 검토합니다. 저장 성공 후 재조회에 실패했다는 안내가 나오면 중복 저장하지 말고 파일 상태를 확인합니다.

### MCP 서버 설정

1. 편집할 설정 파일을 열고 **MCP 서버**로 이동합니다.
2. **서버 추가** 또는 기존 서버 선택 후 **이름 변경·복제·제거**를 사용합니다.
3. 로컬 스키마가 정의한 command·args·URL·timeout·활성화 등 필드를 수정합니다. 전송 방식 변경 시 제거될 필드를 확인합니다.
4. 비밀·헤더 맵은 새 키와 값을 명시적으로 입력합니다. 변경하지 않은 비밀은 원본에 유지됩니다.
5. **변경 검토 →**를 누른 뒤 **백업 후 저장 확정**으로 저장합니다. 서버 실행·연결 테스트는 하지 않습니다.

MCP 필드 메타데이터가 없거나 스키마 미지정이면 편집 제한 안내가 표시됩니다. 이 경우 지원 필드를 추측하여 편집 권한을 넓히지 않습니다.

### Skills 탐색

1. **스킬 탐색기 → 폴더 선택**에서 `.agents`, `skills` 또는 프로젝트 폴더를 선택합니다.
2. 카탈로그에서 이름·설명으로 검색하고 스킬을 선택합니다.
3. 파일 목록에서 허용된 텍스트 파일을 선택해 **문서 / 소스 / 참조** 탭을 확인합니다.
4. 확인된 로컬 참조는 파일 ID 기반으로 이동합니다. 바이너리·크기 초과·허용되지 않은 경로는 미리보기를 제한합니다.
5. 외부에서 파일을 바꿨다면 **새로고침**합니다. 이 화면에는 스킬 수정·삭제·실행 기능이 없습니다.

### 설정 비교

현재 대상을 연 상태에서 **설정 비교**로 이동해 다른 등록 대상을 선택합니다. 저장된 원본 스냅샷을 비교하며 편집 중인 초안은 포함하지 않습니다. 상속·관리 정책을 합친 최종 실행값을 의미하지 않습니다.

## 5. 테스트와 검증 범위

프런트 빌드 후 백엔드를 검사합니다.

```powershell
Set-Location -LiteralPath 'D:\work\config.toml_management\src\frontend'
npm test -- --maxWorkers=1
npm run typecheck
npm run build

Set-Location -LiteralPath 'D:\work\config.toml_management'
python -m pytest -c src/pyproject.toml
```

2026-11-29 이 대화에서 인증 제거 변경 전에 수행한 자동 검증 이력입니다. 현재 인증 제거 변경을 포함한 최종 검증 결과가 아니며, 아래 수치를 최신 결과로 해석하지 않습니다. 이 README 수정에서는 코드를 바꾸거나 아래 테스트를 다시 실행하지 않았습니다.

| 검사 | 확인 결과 |
| --- | --- |
| 백엔드 pytest | 58개 통과, 추가 subtest 20개 통과 |
| 프런트엔드 Vitest | 8개 파일, 43개 테스트 통과 |
| TypeScript / Vue 타입 검사·Vite 빌드 | 통과 |
| 최종 빌드의 실제 HTTP 제공·검토·저장·백업 회귀 | 통과, 백엔드 전체에 포함된 1개 케이스 재실행 |

테스트 근거: [MCP HTTP 통합](D:/work/config.toml_management/tests/integration/test_mcp_api.py), [Skills HTTP 통합](D:/work/config.toml_management/tests/integration/test_skills_api.py), [실제 HTTP 회귀](D:/work/config.toml_management/tests/integration/test_static_network.py), [프런트 테스트](D:/work/config.toml_management/src/frontend/tests).

제한된 샌드박스에서는 Windows ACL·자식 프로세스 제한으로 테스트 실행 권한이 별도로 필요할 수 있습니다. 이는 앱이 관리자 권한을 요구한다는 뜻은 아닙니다. 기존 Starlette/httpx·Node 실행기 경고가 있으며, 실제 브라우저 시각·키보드·OS 선택창과 세 OS 실기는 **검증되지 않음**입니다. 225개 ST 명세 전체를 실행 통과한 것으로 간주하지 않습니다.

## 6. 현재 제한 사항

- 설정 파일 생성, 영속 최근 목록, 수동 백업·복원·백업 삭제는 제공하지 않습니다.
- 공식 모든 버전의 스키마 전체 매핑, 스키마 자동 업데이트, 자체 stdio MCP 브리지는 완료되지 않았습니다.
- 등록 목록은 탭 메모리 전용이며 비교는 최종 상속·병합 결과를 계산하지 않습니다.
- 외부 프로세스에 의한 파일 교체 경쟁을 모든 OS에서 완전히 제거했다고 보장하지 않습니다.

## 7. 소스와 설계 문서

| 자료 | 경로 |
| --- | --- |
| 구현·기동 상세 | [src/README.md](D:/work/config.toml_management/src/README.md) |
| 실제 설정 입출력 없는 메모리 데모 | [prototype/index.html](D:/work/config.toml_management/prototype/index.html) |
| 요건·이벤트·인수 기준 | [요건정의.md](D:/work/config.toml_management/design/요건정의.md) |
| 아키텍처·저장·보안·API | [시스템사양정의.md](D:/work/config.toml_management/design/시스템사양정의.md) |
| 화면 구성 | [화면디자인.md](D:/work/config.toml_management/design/화면디자인.md) |
| 자체 MCP 브리지의 목표 계약 | [MCP상세설계.md](D:/work/config.toml_management/design/MCP상세설계.md) |
| 시스템 테스트 명세 | [tests/README.md](D:/work/config.toml_management/tests/README.md) |

설계 문서는 목표 사양입니다. 현재 지원 여부는 이 README의 구현 범위와 소스·테스트를 함께 확인합니다. 자체 MCP 관련 v0.3 설계의 충돌 규칙은 해당 설계 문서를 따르며, 앱은 공개 REST 서비스가 아닌 로컬 UI 전용 내부 API를 사용합니다.
