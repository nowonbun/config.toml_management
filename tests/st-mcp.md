# 자체 MCP 시스템 테스트

총 50개 케이스이며 모두 미실행(검증되지 않음)이다.
공통 실행·증거·초기화는 [ST 안내](README.md)를 적용한다.
외부 MCP 설정 편집이 아니라 앱이 제공하는 stdio MCP 서버의 테스트다.

## MCP 시험 구성

*   시험 클라이언트 A: READ, config G 및 skill root R만 허용.
*   시험 클라이언트 B: PROPOSE_WRITE, config G/P 허용.
*   시험 클라이언트 C: 미승인. 허용되지 않은 config X와 root X도 별도로 준비.
*   각 클라이언트는 독립 연결·페어링·세션을 사용한다. 이름이 같아도 동일 주체로 보지 않는다.
*   정상 제안은 G의 선택 스키마에서 허용된 비민감 boolean/enum 설정을
    현재 base_revision으로 set한다. 실제 비밀·command·신뢰 정책은 사용하지 않는다.
*   정상 제안 전후, GUI 승인 전후 원본 해시·백업 수·요청 상태·감사 메타데이터를
    확인한다. 시간이 필요한 케이스는 시험용 시간 제어 또는 실제 경과를 기록한다.

## 연결·권한 및 조회

근거: 요건 정의 10절 FR-16/17/19/20, NF-09;
MCP 상세 설계 1~3/6/7절; 시스템 사양 18절; 화면 디자인 10절.

| ID | 추적 | 사전조건·절차 | 기대 결과 |
| --- | --- | --- | --- |
| ST-MCP-001 | MCP-01, MT-01 | 앱 실행·MCP 기본 비활성 상태에서 클라이언트 연결/호출 | MCP_DISABLED; 조회·제안 모두 차단; 파일·권한 불변 |
| ST-MCP-002 | FR-16, MT-10 | 관리 앱이 꺼진 상태에서 stdio 브리지 기동 | APP_OFFLINE 및 안내; 연결 종료; 별도 DB writer/관리 앱 자동 저장 없음 |
| ST-MCP-003 | MCP-01 | 활성화 권한 안내에서 취소 후 연결 시도 | 비활성 유지; 세션 발급 없음 |
| ST-MCP-004 | MCP-01, MCP-03 | 활성화 후 연결 식별자·일회성 코드 대조, GUI 승인 | 승인된 주체에만 메모리 세션 발급; stdout은 프로토콜만, stderr에 비밀 없음 |
| ST-MCP-005 | MCP-03, MT-01 | C가 승인 없이 도구 호출; A와 동일한 이름으로 재시도 | AUTH_REQUIRED; 이름 위장으로 세션·대상 권한 얻지 못함 |
| ST-MCP-006 | MCP-02, MT-10 | 공백·역슬래시 포함 Windows 설치 경로에서 등록 설정 복사 후 TOML 파싱 | command 절대 경로·args 일치; 올바른 이스케이프; 비밀 없음; Codex 파일 자동 수정 없음 |
| ST-MCP-007 | MT-02 | A로 config_list, skill_root_list 호출 | G/R만 반환; X/P 노출 없음; opaque UUID·안전한 표시명 사용 |
| ST-MCP-008 | MT-02 | A로 config_get 호출; secret/env/free-string canary 포함 데이터 사용 | 설정 여부·타입·revision과 안전값/마스킹; 원본 TOML·env 값·비밀 원문 없음 |
| ST-MCP-009 | FR-17 | A로 schema_get의 config G 및 문자열 배열 path 조회 | 해당 타입·enum·제약·설명 반환; 원본 파일 불변 |
| ST-MCP-010 | FR-17 | B로 config_compare G/P 호출; 정책 override 불명 환경 | 마스킹 비교·출처·불확실성 표시; 최종 적용값 단정 없음 |
| ST-MCP-011 | FR-17 | A로 mcp_server_list G 및 backup_list G 호출 | 서버명/transport/활성 여부와 백업 ID/시각/크기만 계약대로; command/env/백업 본문 없음 |
| ST-MCP-012 | FR-19, MT-11 | A로 skill_list R 호출; 본문·설명에 canary 삽입 | 이름·마스킹 설명·구조 경고만; SKILL.md 본문·스크립트·파일 수정 없음 |
| ST-MCP-013 | MT-02, MT-08 | A로 X 또는 미허용 P/R의 조회·제안 시도 | ACCESS_DENIED; 등록 여부·경로·내용·비밀 미노출 |
| ST-MCP-014 | MT-03 | READ 클라이언트 A로 유효 config_propose_patch 호출 | ACCESS_DENIED; 요청 승인 큐 및 파일 쓰기 생성 없음 |
| ST-MCP-015 | MCP-03, MCP-07, MT-05 | B의 PENDING 생성 후 GUI 권한 철회; 재호출/승인 시도 | soft revoke·세션 폐기·대기 취소; 즉시 접근 차단; 원본 불변 |
| ST-MCP-016 | FR-20, NF-09 | MCP로 자기 권한·연결 설정·신뢰 정책 변경 및 새 대상 등록 시도 | 대응 도구 미제공 또는 민감 변경 차단; GUI 밖 권한 확대 없음 |

## 입력 계약·응답 제한 및 민감 경계

근거: MCP 상세 설계 3/6절, MT-08/11; 요건 정의 FR-18/19, NF-09.
해당 도구별 JSON Schema를 먼저 확보하고 정상 입력에서 한 요소씩 변형한다.
거부 케이스는 원본과 기존 요청이 변경되지 않고 비밀 없는 오류가 나야 한다.

| ID | 추적 | 사전조건·절차 | 기대 결과 |
| --- | --- | --- | --- |
| ST-MCP-017 | 도구 계약 | 정상 입력에 미정의 속성 추가; 필수 config_id 누락; UUID 대신 경로 전달을 각각 시험 | Schema 검증 거부; 추가 속성/누락/형식 우회 없음 |
| ST-MCP-018 | 도구 계약 | 목록 기본 limit, 100, 101 및 다른 세션 cursor 시험 | 기본 50·최대 100 준수; 초과/세션 불일치 거부; 페이지 중복·누락 없음 |
| ST-MCP-019 | 도구 계약 | 제안 path를 점 연결 문자열로 전달; 배열의 my.server 단일 segment도 별도 시험 | 문자열 path 거부; 배열 키를 임의 분할하지 않음; 허용 비민감 경로만 처리 |
| ST-MCP-020 | 변경 요청 계약 | set/unset 정상 조합 후 unset에 value 추가 및 미지원 op 호출 | set/unset만 허용; unset value 및 다른 op 거부; 유효 제안도 승인 전 파일 불변 |
| ST-MCP-021 | 변경 요청 계약 | 서로 독립된 100개 작업/64KiB 이하 제안; 101개 및 64KiB 초과도 별도 호출 | 경계 내 입력은 다른 검증 충족 시 수락; 각각 초과는 거부; 부분 적용 없음 |
| ST-MCP-022 | 변경 요청 계약 | 동일 path 두 번 및 부모/자식 path를 한 요청에 포함 | 중복/충돌 요청 전체 거부; 순서에 따라 결과가 달라지는 적용 없음 |
| ST-MCP-023 | MT-08 | unknown 키·secret·command·scope/정책 위반 각각 제안 | 민감 경로는 SENSITIVE_FIELD, 타입 등은 VALIDATION_FAILED 등 계약 오류; GUI 직접 관리 안내 |
| ST-MCP-024 | MT-08 | 일반 문자열에 시험용 토큰 패턴 canary 포함해 제안 | 의심 비밀 차단; 응답·diff·로그·DB에 canary 원문 없음 |
| ST-MCP-025 | MT-08, MT-11 | 도구 목록 조회 후 임의 파일 읽기·명령·스킬 쓰기/실행·비밀 조회·복원 도구 호출 | 금지 도구 없음/호출 거부; 파일·프로세스·복원 상태 불변 |
| ST-MCP-026 | 도구 응답 계약 | 정상 조회·검증 실패 조회를 각각 실행 | structuredContent와 호환 텍스트 요약; 오류는 isError=true, code/message/requestId; 경로/비밀 없음 |
| ST-MCP-027 | 응답 크기 제한 | 1MiB를 넘는 조회 데이터 구성 후 모든 페이지 순회 | 최대 응답 제한·페이지 분할; 누락/중복 없이 조회; 단일 거대 원문 노출 없음 |
| ST-MCP-028 | RATE_LIMITED | 채택된 한도를 확인하고 B에서 분당 60/61회 및 PENDING 10/11개 경계 시험 | 제안 기본값 채택 시 초과 RATE_LIMITED; 다른 클라이언트 한도와 구분; 거부 건 저장 없음 |

## 제안·GUI 승인 및 수명 주기

근거: 요건 정의 MCP-04~07, FR-18; MCP 상세 설계 4절, MT-04~07;
화면 디자인 10절. B의 권한과 최신 revision을 준비한다.
종료 상태에서 같은 승인 요청을 반복해도 재저장되지 않아야 한다.

| ID | 추적 | 사전조건·절차 | 기대 결과 |
| --- | --- | --- | --- |
| ST-MCP-029 | MCP-04, MT-04 | B로 정상 제안 후 request_status 조회; GUI 변경 요청 열기 | PENDING·request_id·마스킹 diff·만료 반환; 클라이언트/대상/revision/경고 표시; 원본 불변 |
| ST-MCP-030 | MCP-04 | 요청 검토에서 닫기; 다시 열어 상태 조회 | 승인하지 않고 PENDING 유지; 저장·백업 생성 없음 |
| ST-MCP-031 | MCP-05, MT-04 | 유효 PENDING을 GUI에서 승인 및 저장 | APPLYING→COMMITTED; 권한/TTL/revision/hash 재검사; 백업·원자 저장·이력; 재열기 값 일치 |
| ST-MCP-032 | MCP-06, MT-05 | 요청 검토에서 거절 후 request_status 조회 | REJECTED; 거절 메시지·감사; 원본·백업 불변 |
| ST-MCP-033 | MT-05 | PENDING 생성 후 생성 시각+10분 직전과 만료 경계에서 승인 시험 | 유효 구간만 허용; expires_at 도달 후 EXPIRED/REQUEST_EXPIRED; 만료 patch 적용 없음 |
| ST-MCP-034 | FR-18 | B가 자기 PENDING을 request_cancel 후 상태 조회·GUI 승인 시도 | CANCELLED; 승인·저장 안 됨; 취소 결과 확인 가능 |
| ST-MCP-035 | 도구 권한 | 별도 PROPOSE_WRITE 클라이언트가 B의 request_status/request_cancel 시도 | 본인 요청 범위 밖 접근 거부; B 요청 상태·파일 불변 |
| ST-MCP-036 | MCP-07, MT-05 | PENDING 중 MCP 비활성화 또는 연결 해제 후 재호출 | 세션 폐기·해당 대기 취소·후속 호출 차단; GUI에서 재승인 우회 없음 |
| ST-MCP-037 | MT-07 | 동일 클라이언트/멱등키/동일 patch 재요청; 완료 후에도 반복 | 기존 request/result 반환; 요청·백업·저장 최대 1회 |
| ST-MCP-038 | MT-07 | 같은 클라이언트/멱등키를 다른 patch hash로 재사용 | 요청 거부; 기존 요청 내용·결과 변경 없음 |
| ST-MCP-039 | MT-07 | GUI 승인 더블 클릭 및 두 탭에서 동시 승인 | 파일별 잠금·중복 방지; 저장/백업 최대 1회; 하나의 최종 결과 |
| ST-MCP-040 | NF-09 | GUI 세션 또는 CSRF 누락/위조로 승인 API 직접 호출 | 승인 거부; PENDING 원본 불변; MCP 입력으로 승인 우회 불가 |
| ST-MCP-041 | 승인 재검증 | 검토 후 승인 직전 권한을 READ로 낮추거나 시험 훅으로 patch hash 불일치 주입 | 재검사로 승인 차단; 검토와 다른 patch 적용 없음; 실패 사유 기록 |
| ST-MCP-042 | MT-06 | B 제안 후 UI 저장 또는 시험 외부 편집으로 revision 변경 → B 승인 | CONFLICT/REVISION_CONFLICT; 최신 파일 보존; 새 조회/제안 안내 |

## DB·감사·복구 및 OS 연결

근거: MCP 상세 설계 4~7절, FR-21; 시스템 사양 13/18절.
장애 주입은 시험용 앱·DB·파일에 한정한다. 재기동 뒤 세션 및 patch 원문이
영속 저장되어 자동 실행되지 않는지 확인한다.

| ID | 추적 | 사전조건·절차 | 기대 결과 |
| --- | --- | --- | --- |
| ST-MCP-043 | MT-09 | DB 불가 상태에서 새 제안 및 기존 PENDING 승인 | DB_UNAVAILABLE; 두 쓰기 경로 차단; 파일 불변; 입력 원문 로깅 없음 |
| ST-MCP-044 | FR-21, MT-09 | 감사 insert 실패 주입 후 새 도구 호출; 이미 파일 교체된 작업도 별도 시험 | 새 호출 차단; 이미 저장된 파일 자동 롤백/중복 저장 없음; 기존 저널로 복구 |
| ST-MCP-045 | MT-09 | PENDING 상태에서 앱 강제 종료·재기동 후 기존 세션/요청 확인 | 세션 폐기; 메모리 patch 없는 요청 EXPIRED; 자동 실행/재승인 생략 없음 |
| ST-MCP-046 | MT-09 | APPLYING 중 원본 교체 전/후 강제 종료, 재기동 | operations 저널/해시로 복구; 불명확 시 NEEDS_REVIEW; 재승인 없이 재실행 없음 |
| ST-MCP-047 | MCP-08, FR-21 | 성공·거절·실패 호출 후 기간/도구/결과 필터 조회; 빈 기간도 조회 | client/target/tool/result/시각/duration 메타데이터 정확; 빈 결과 안내; 인수/patch/diff/세션/비밀 원문 없음 |
| ST-MCP-048 | FR-21 | 기본 90일 및 사용자 지정 보관을 시험 시계로 경과; 미완료/복구 필요 레코드 포함 | 오래된 일반 감사만 정책대로 정리; 미완료·복구 필요 레코드 보존; 음수 duration 거부 |
| ST-MCP-049 | MT-10 | Windows/macOS/Linux 비관리자 환경에서 실제 Codex 등록·재연결·초기화·tools/list·조회 | stdio/로컬 IPC 정상; 사용자 전용 ACL/권한; 원격 HTTP/SSE 제공 없음; 프로토콜에 진단 혼입 없음 |
| ST-MCP-050 | FR-16, MT-10 | MCP 연결 상태에서 GUI 앱 종료 후 기존 연결 호출·앱 재기동 | 연결·세션 종료; 후속 도구 접근 차단; 재기동 후 새 페어링 필요; patch 자동 실행 없음 |
