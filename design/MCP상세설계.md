# 자체 MCP 서버 상세 설계 v0.3

## 1. 목적 및 연결
사람과 AI가 동일한 설정 관리 서비스 사용. 기본 비활성. 첫 버전은 stdio만 지원하며 원격 HTTP/SSE는 제외한다. 실행 중인 로컬 앱에 연결하는 브리지를 별도 CLI 모드로 패키징한다. stdout은 MCP 프로토콜 전용, stderr는 비밀 없는 진단 전용. 앱 미기동 시 APP_OFFLINE 반환. 등록 예시(실제 절대 경로는 설치 환경에서 생성):

```toml
[mcp_servers.codex_control_center]
command = "/absolute/path/codex-control-center"
args = ["mcp", "--stdio"]
```

Windows 경로는 TOML serializer로 이스케이프한다. 등록 설정은 복사만 하며 자동으로 Codex 설정을 변경하지 않는다. Codex 재연결/재기동이 필요할 수 있다.

## 2. 인증 및 권한
브리지는 로컬 사용자 전용 IPC로 앱에 연결하고 일회성 페어링 요청을 생성한다. GUI에 연결 식별자와 일회성 코드 표시, 사용자 확인 후 세션 발급. 클라이언트가 주장하는 이름은 신뢰하지 않는다. 세션은 메모리에만 저장하고 재기동/연결 종료 시 폐기한다. 권한은 클라이언트별로 READ 또는 PROPOSE_WRITE, 대상 config ID/skill root ID 허용 목록으로 제한한다. 권한 변경 시 즉시 재검사한다. GUI에서만 대상 등록 가능. MCP로 자신의 권한 변경, 자체 연결 설정 변경, 신뢰 정책 변경 또는 비밀값 수정 불가. 모든 쓰기 요청은 GUI 승인 필수. 로컬 동일 사용자 악성 프로세스에 대한 완전한 격리는 보장하지 않는다.

## 3. 도구 계약
모든 입력은 JSON Schema로 검증하며 추가 속성 거절. ID는 opaque UUID, path는 문자열 배열, cursor는 세션에 묶인 불투명 토큰. 목록 limit 기본 50 최대 100. 응답은 structuredContent와 호환용 텍스트 요약을 제공하며 오류는 isError=true와 code/message/requestId를 반환한다. 비밀값과 자유 문자열은 보수적으로 마스킹하며 스킬 본문/원본 TOML/환경변수 값은 반환하지 않는다.

| 도구 | 입력 | 반환 | 권한 |
|---|---|---|---|
| config_list | cursor?, limit? | 허용 config ID, scope, 표시명, revision | READ |
| config_get | config_id, paths?, cursor? | 키별 타입, 설정 여부, 안전한 값 또는 마스킹, revision | READ |
| schema_get | config_id, path? | 타입, enum, 제약, 설명 | READ |
| config_compare | global_id, project_id | 마스킹 비교, 출처, 불확실성 | READ |
| config_propose_patch | config_id, base_revision, operations, idempotency_key | request_id, 상태, 마스킹 diff, 만료 | PROPOSE_WRITE |
| mcp_server_list | config_id | 등록 서버 이름, transport, 활성 여부 | READ |
| skill_list | root_id, cursor? | 스킬 이름, 마스킹된 설명, 구조 경고 | READ |
| skill_root_list | cursor? | 허용 root ID, 표시명 | READ |
| backup_list | config_id, cursor? | 백업 ID, 시각, 크기 | READ |
| request_status | request_id | 본인 요청 상태, 오류 코드 | PROPOSE_WRITE |
| request_cancel | request_id | 취소 상태 | PROPOSE_WRITE |

MCP 서버 추가/수정/삭제는 config_propose_patch의 mcp_servers 하위 구조화 patch로 처리한다. 백업 복원 및 원본 파일 삭제, 명령 실행, 임의 파일 읽기, 비밀 열람 도구는 제공하지 않는다.

### 변경 요청 예시
```json
{"config_id":"<uuid>","base_revision":"<sha256>","operations":[{"op":"set","path":["model_reasoning_effort"],"value":"high"}],"idempotency_key":"<uuid>"}
```
set/unset만 허용, unset은 value 금지. 최대 100개 작업/64KiB 요청. 중복 경로와 부모-자식 충돌 거절. schema 타입, scope, 민감도, 정책, 기존 파일 revision을 검증한다. unknown/secret/실행 명령 등 민감 경로는 MCP 변경 제안에서 차단하고 GUI에서 직접 관리하도록 안내한다. 일반 설정의 자유 문자열도 비밀 패턴 검사 후 의심 시 차단한다.

## 4. 승인 및 저장
1. 요청 인증 및 권한 검사 → 구조화 patch 검증 → 마스킹 diff 생성.
2. 요청을 PENDING으로 생성하고 GUI에 알림. 실제 patch는 메모리에만 보관, TTL 10분.
3. GUI 검토 시 클라이언트, 대상, revision, diff, 경고 표시. 승인 버튼은 GUI 세션 및 CSRF 검증 필수.
4. 승인 시 권한, TTL, revision, patch hash를 다시 검사. 동일 파일 잠금 획득 후 기존 백업/저장 서비스 호출.
5. 성공 COMMITTED, 거절 REJECTED, 만료 EXPIRED, 취소 CANCELLED, 충돌 CONFLICT, 실패 FAILED. 승인 중 상태 APPLYING. 중복 요청은 동일 클라이언트/idempotency key 및 동일 hash일 때 기존 결과 반환; 다른 hash는 거절.
6. 재기동 시 메모리 patch가 없는 PENDING은 EXPIRED 처리. APPLYING은 기존 operations 저널로 복구하고 불명확하면 NEEDS_REVIEW. 재승인 없이 재실행하지 않는다.

## 5. SQLite 확장
기존 DB에 Alembic migration 추가. UTC ISO-8601, UUID TEXT PK. 세션 토큰·patch 원문·비밀값·diff 본문은 DB에 저장하지 않는다.

| 테이블 | 컬럼 및 제약 |
|---|---|
| mcp_clients | id PK, label NOT NULL, enabled INTEGER CHECK 0/1, mode CHECK READ/PROPOSE_WRITE, created_at, revoked_at nullable |
| mcp_config_grants | client_id FK, config_id FK, PRIMARY KEY(client_id,config_id) |
| mcp_skill_grants | client_id FK, root_id FK, PRIMARY KEY(client_id,root_id) |
| mcp_requests | id PK, client_id FK, config_id FK, operation_id FK nullable, base_revision, patch_hash, idempotency_key, state, created_at, expires_at, finished_at nullable, error_code nullable, UNIQUE(client_id,idempotency_key) |
| mcp_audit | id PK, client_id FK nullable, request_id FK nullable, tool_name, target_id nullable, result_code, created_at, duration_ms CHECK >=0 |

인덱스 mcp_requests(state,expires_at), mcp_audit(created_at), mcp_audit(client_id,created_at). 권한 철회는 soft revoke 및 세션 폐기. 감사 이력 기본 90일 보관, 사용자 설정 가능; 미완료 요청 및 복구에 필요한 레코드는 삭제 제외. DB 장애 시 변경 제안 및 승인 차단. 감사 기록 실패 시 새 호출 차단; 이미 저장된 파일은 기존 복구 저널로 처리한다.

## 6. 오류 및 화면 메시지
| 코드 | 메시지 | 처리 |
|---|---|---|
| APP_OFFLINE | 관리 프로그램을 먼저 실행하세요. | 연결 종료 |
| MCP_DISABLED | MCP 연결이 비활성화되어 있습니다. | 연결 차단 |
| AUTH_REQUIRED | 화면에서 연결을 승인하세요. | 도구 접근 차단 |
| ACCESS_DENIED | 해당 대상에 대한 접근 권한이 없습니다. | 변경 없음 |
| SENSITIVE_FIELD | 해당 설정은 웹 화면에서 직접 관리하세요. | 변경 없음 |
| VALIDATION_FAILED | 설정값이 공식 사양과 일치하지 않습니다. | 요청 거절 |
| REVISION_CONFLICT | 파일이 외부에서 변경되었습니다. | 새 조회 및 제안 필요 |
| REQUEST_EXPIRED | 변경 요청의 승인 시간이 만료되었습니다. | 새 제안 필요 |
| DB_UNAVAILABLE | 이력을 기록할 수 없어 처리를 중단했습니다. | 쓰기 차단 |
| RATE_LIMITED | 요청이 너무 많습니다. 잠시 후 다시 시도하세요. | 재시도 안내 |

클라이언트별 분당 60회, 대기 변경 요청 최대 10개를 초기 기본값으로 제안한다. 조회는 최대 1MiB 응답, 제한 초과 시 페이지 분할. 파일 경로 및 비밀값은 오류에 포함하지 않는다.

## 7. 테스트 및 완료 조건
| ID | 테스트 | 기대 결과 |
|---|---|---|
| MT-01 | 비활성/미승인 연결 | 조회·변경 모두 차단 |
| MT-02 | 승인된 조회 | 허용 대상만 반환, 비밀 마스킹 |
| MT-03 | READ 권한 변경 요청 | ACCESS_DENIED |
| MT-04 | 정상 변경 제안 | 승인 전 원본 동일, 승인 후 백업 및 저장 |
| MT-05 | 거절/만료/철회 | 원본 동일, 상태 및 감사 기록 |
| MT-06 | UI 동시 저장/외부 수정 | revision 충돌, 덮어쓰기 금지 |
| MT-07 | 중복 승인/요청 | 저장 최대 1회 |
| MT-08 | 민감 경로/임의 경로/명령 | 차단 및 비밀 없는 오류 |
| MT-09 | 앱 강제 종료/DB 장애 | 복구 저널 일관성, 자동 재실행 금지 |
| MT-10 | Windows/macOS/Linux Codex 연결 | stdio 초기화, 목록 및 호출 정상 |
| MT-11 | 스킬 쓰기/실행 시도 | 해당 도구 없음, 원본 동일 |

구현 전 설계안이며 SDK 버전, IPC 패키징, OS별 실제 연결, 민감 필드 분류 및 전체 공식 스키마 검증은 아직 수행하지 않았다.
