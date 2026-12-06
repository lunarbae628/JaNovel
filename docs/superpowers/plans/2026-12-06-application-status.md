# 지원 상태 개편 구현 계획

> 실행자는 `superpowers:executing-plans` 또는 `superpowers:subagent-driven-development`로 작업별 체크박스를 진행한다.

**목표** — 지원 건의 "지원 단계"를 노션 데이터베이스의 Status 속성 같은 **상태**로 바꾼다. 계정마다 상태 목록이 하나 있고, 모든 지원 건이 그 목록에서 하나를 고른다. 상태마다 이름·색·묶음(시작 전 / 진행 중 / 종료)·순서가 있고, 사용자가 더하고 고치고 지울 수 있다. 처음에는 자주 쓰는 상태를 미리 채워 둔다.

**구조** — 서버에 계정별 상태 테이블(`application_statuses`)을 두고 지원 건은 상태 id 하나를 가리킨다. 지금의 상태 열거형(`application_status`), 현재 전형(`current_stage_id`), 종료 당시 전형 이름(`outcome_stage_name`), 4단계에서 만든 결과 선택지(`application_outcome_options`, `outcome_option_id`, `/api/application-outcomes`)는 이 구조로 대신하고 없앤다. 채용 절차(전형)는 지원 건마다 따로 두는 정보로 남고 상태와 연결하지 않는다.

**기술** — Spring Boot·JPA·JdbcClient·PostgreSQL·MockMvc, React·TanStack Query 5·node:test. [4단계 계획](2026-12-05-server-source-stage4.md#task-1-지원-결과-선택지와-목록-요약) · [설계 원문](../../planning/15-server-source-frontend.md#서버에-없는-데이터)

## 사용자가 정한 것

- 화면 이름 "지원 단계"·"현재 단계"를 **상태**로 바꾼다. 채용 절차 쪽은 계속 **전형**이라고 부른다.
- 상태는 노션 Status 속성처럼 계정 전체가 같이 쓰는 목록 하나다. 사용자가 상태를 만들고 고칠 수 있다(필터·정리용).
- 기본 목록을 미리 채워 둔다(서류 제출, 합격·불합격 등). 공고마다 전형에서 상태를 자동으로 만들지 않는다. 공고마다 전형 이름이 달라 같은 결과를 한 상태로 거를 수 없게 되기 때문이다.

## 상태 규칙

- 상태: `id`, `name`(1~30자), `color`, `group`(`not_started` 시작 전 / `in_progress` 진행 중 / `done` 종료), `position`.
- 색: `gray`, `blue`, `purple`, `green`, `ochre`, `pink`, `red`. 화면에서는 노션처럼 색 점과 옅은 배경의 칩으로 보인다.
- 기본 목록(계정이 상태를 처음 쓸 때 만든다):

| 순서 | 이름 | 색 | 묶음 |
|---|---|---|---|
| 1 | 관심 | gray | 시작 전 |
| 2 | 작성 중 | ochre | 진행 중 |
| 3 | 서류 제출 | blue | 진행 중 |
| 4 | 서류 합격 | purple | 진행 중 |
| 5 | 면접 합격 | purple | 진행 중 |
| 6 | 최종 합격 | green | 종료 |
| 7 | 서류 불합격 | red | 종료 |
| 8 | 면접 불합격 | red | 종료 |
| 9 | 지원 취소 | gray | 종료 |

- 기본 목록도 다른 상태와 똑같이 고치고 지울 수 있다.
- 새 지원 건은 **시작 전** 묶음의 첫 상태로 등록한다. 시작 전 상태가 없으면 전체 목록의 첫 상태다.
- 상태는 하나 이상 남아야 한다. 지원 건이 쓰는 상태를 지울 때는 옮길 상태를 고른다. 쓰는 지원 건이 없으면 바로 지운다.

## 공통 기준

- 구현 전 해당 작업의 테스트를 먼저 실행해 기대한 이유로 실패하는지 확인하고, 구현 후 같은 명령을 다시 실행한다. JUnit에는 한국어 `@DisplayName`, node:test에는 사용자가 관찰할 수 있는 결과를 적는다.
- V1을 직접 고치고 [DBML](../../planning/posting-reference-proposal.dbml)도 맞춘다. 자동 테스트는 Testcontainers를 쓴다. **개발 DB 초기화는 사용자 동의를 받은 뒤에만 한다**(Task 4 시작 전에 묻는다). 지워질 데이터는 개발 DB의 모든 지원 건·작성 이력·일정·면접·녹음 파일 기록이다. [면접 준비 화면 정리 계획](2026-12-06-interview-prep-layout.md)의 Task 3도 V1을 고치므로, 두 계획을 이어서 실행하면 초기화를 한 번만 한다.
- 상태 목록에는 버전(`If-Match`)을 두지 않는다. 같은 계정의 상태 변경은 `users` 행을 `FOR UPDATE`로 잠가 차례로 처리한다. 지원 건의 상태 변경은 지금처럼 지원 건 버전을 쓴다.
- 화면 문구는 꼭 필요한 정보와 동작만 둔다.
- API는 [API 개발 순서](../../../AGENTS.md#api-개발-순서)대로 `@Operation`·`@ApiResponse`·`@Schema`를 달고 MockMvc로 성공·오류·다른 사용자 차단을 확인한다.
- 코드 경로는 저장소 루트 기준이다. Java 파일은 `backend/src/main/java/com/janovel/domain/`, JUnit 파일은 `backend/src/test/java/com/janovel/domain/` 아래에 있다. Gradle 명령만 `backend/`에서 실행한다.
- 작업마다 의사결정 로그에 기록하고, 커밋 전에 staged diff와 검증 결과를 확인한다. 커밋 메시지에 공동 작성자 줄을 넣지 않는다.

## 리뷰에서 확인할 조건

| 조건 | 확인할 결과 | 작업 |
|---|---|---|
| 처음 쓰는 계정에서 두 탭이 동시에 상태 목록을 받거나 지원 건을 등록한다 | 기본 목록은 한 번만 생긴다 | 1 |
| 지원 건 3개가 쓰는 "면접 합격"을 지우며 "서류 합격"으로 옮긴다 | 세 지원 건이 서류 합격이 되고 각 지원 건 버전이 오른다. 열어 둔 다른 탭은 다음 저장에서 "다른 곳에서 바뀌었어요"를 본다 | 1·3 |
| 상태를 하나만 남기고 지우려 한다 | 마지막 상태는 지울 수 없다고 안내한다 | 1·3 |
| "서류 합격"의 묶음을 종료로 바꾼다 | 지원 현황 상단의 진행 중·종료 개수가 바로 바뀐다 | 2·3 |
| 다른 탭에서 지운 상태를 이 탭에서 고른다 | `400 STATUS_NOT_FOUND` 안내가 뜨고 상태가 서버 값으로 돌아간다. 다시 불러오면 메뉴에서 사라진다 | 1·3 |
| 상태 이름을 다른 상태와 같게 바꾼다 | 중복 안내가 뜨고 입력한 이름은 칸에 남는다 | 1·3 |

## Task 1. 서버 상태 테이블과 API

**파일** — `backend/src/main/resources/db/migration/V1__initial_schema.sql`, `docs/planning/posting-reference-proposal.dbml`, `application/entity/Application.java`, `application/entity/ApplicationOutcomeOption.java`·`application/model/ApplicationStatus.java`·`application/dto/ApplicationProgress.java`(지운다), `application/dto/{ApplicationSummary,ApplicationDetail,ApplicationRegistration}.java`, `application/app/ApplicationService.java`, `application/app/OutcomeOptions.java`(→ `ApplicationStatuses.java`), `application/api/ApplicationOutcomeController.java`(→ `ApplicationStatusController.java`), `application/dto/ApplicationOutcome.java`(→ `ApplicationStatusView.java`), 새 `application/dto/{ApplicationStatusInput,ApplicationStatusOrder,ApplicationStatusChange}.java`, `application/api/ApplicationController.java`, `application/exception/ApplicationErrorCode.java`, `global/devseed/DevSeed.java`, `backend/src/main/resources/dev-seed/sample-workspace.json`. 테스트는 `InitialSchemaTests`, `AdditionalEntityMappingsTests`, `application/api/{ApplicationControllerTests,ApplicationEditControllerTests,ApplicationVersionControllerTests,ApplicationOutcomeControllerTests(→ApplicationStatusControllerTests)}`, `application/integration/{ApplicationEntityTests,ApplicationServiceTests,ApplicationDetailServiceTests}`, 개발 예시 통합 테스트. 기존 결과 선택지와 `/progress` 테스트는 새 상태 계약에 맞춰 바꾸고 사라지는 동작만 검증하던 테스트는 지운다.

**스키마**
- 새 `application_statuses(id, user_id, name text NOT NULL, color varchar(10) NOT NULL CHECK (색 목록), "group" varchar(12) NOT NULL CHECK (not_started|in_progress|done), position int NOT NULL)`, 유니크 `(user_id, id)`, 유니크 `(user_id, position)` `DEFERRABLE INITIALLY IMMEDIATE`(순서 변경용), 외래 키 `user_id → users ON DELETE CASCADE`. 이름 중복은 서비스에서 막는다.
- `applications`: `status_id bigint NOT NULL`, 외래 키 `(user_id, status_id) → application_statuses (user_id, id)`(`ON DELETE NO ACTION`, 지울 때 서비스가 먼저 옮긴다). `status`(열거형), `current_stage_id`와 그 외래 키, `outcome_option_id`, `outcome_stage_name`, `application_outcome_options` 테이블, `application_status` 열거형 타입을 지운다.

**상태 API** — 모두 로그인한 계정의 상태만 다루며 남의 상태 id는 `404 STATUS_NOT_FOUND`다.
- `GET /api/application-statuses` → `List<ApplicationStatusView(long id, String name, String color, String group, int applicationCount)>`, `position` 순. 행이 하나도 없으면 기본 목록을 만든다. `applicationCount`는 지울 때 옮길 상태를 물을지 정하는 데 쓴다.
- `POST /api/application-statuses` `{name, color, group}` → 201, 맨 뒤 순서.
- `PATCH /api/application-statuses/{id}` `{name, color, group}` → 200.
- `PUT /api/application-statuses/order` `{ids}` → 200과 목록. 전체 id와 다르면 `400 STATUS_ORDER_MISMATCH`.
- `DELETE /api/application-statuses/{id}?moveTo={otherId}` → 204. 쓰는 지원 건이 있는데 `moveTo`가 없거나 자기 자신이면 `400 STATUS_MOVE_REQUIRED`. 옮길 때 그 지원 건들의 버전을 올린다. 마지막 상태면 `400 STATUS_LAST_ONE`.
- 이름 규칙: 앞뒤 공백을 지운 1~30자, `\x00` 금지. 같은 계정의 다른 상태와 같은 이름이면 `409 STATUS_NAME_DUPLICATE`. 상태가 30개면 추가는 `400 STATUS_LIMIT_EXCEEDED`. 색·묶음이 목록에 없으면 400 검증 오류.
- 추가·고치기·순서·삭제와 기본 목록 생성은 `users` 행을 `FOR UPDATE`로 잠근 뒤 확인하고 쓴다.

**지원 건 API**
- `PUT /api/applications/{id}/progress`를 `PUT /api/applications/{id}/status`(`ApplicationStatusChange(long statusId)`, `If-Match`)로 바꾼다. 남의 상태나 없는 상태는 `400 STATUS_NOT_FOUND`.
- 등록(`POST /api/applications`)은 위 "새 지원 건" 규칙으로 상태를 정한다. 등록 요청에 상태를 받지 않는다.
- 목록·상세 응답은 `statusId`만 준다. `status`·`currentStageId`·`outcomeOptionId`·`outcomeStageName`은 없앤다.
- 전형 수정(`PUT /stages`)은 상태와 무관하다.

**개발 예시** — `sample-workspace.json`의 `status`를 기본 목록 이름으로 바꾼다. 모노랩 "서류 제출", 솔빛테크 "서류 합격", 브릭스 "서류 합격", 루트페이 "관심". DevSeed는 계정의 목록에서 이름으로 상태 id를 찾는다. 이름을 바꾸거나 지워 필요한 상태를 찾을 수 없으면 예시를 넣기 전에 상태 이름을 포함한 예외를 던지고 로컬 백엔드 시작을 멈춘다.

- [x] 테스트를 먼저 고치고 더해 실패를 확인한다: 첫 조회의 기본 목록(이름·색·묶음·순서), 동시 첫 조회·동시 등록에도 한 번만 생김, 추가·고치기·순서·각 오류 코드, 쓰는 상태 삭제(옮길 상태 필요·옮긴 지원 건 버전 증가)와 쓰지 않는 상태 삭제, 마지막 상태 삭제 거절, 남의 상태 404, 지원 건 상태 변경과 남의 상태 거절, 새 지원 건의 기본 상태, 개발 예시 4건의 상태와 예시 상태 이름이 없는 계정의 실행 중단, 스키마의 외래 키·`CHECK`.
- [x] 구현한다. Swagger UI에서 경로·오류 응답·설명을 확인한다.
- [x] `cd backend && ./gradlew test` 통과 후 커밋한다.

## Task 2. 프론트 상태 데이터

**파일** — `frontend/src/applications-query.js`, `frontend/test/applications-query.test.js`.

- `statusesKey = ['application-statuses']`와 새 함수만 추가한다. `applicationsApi`에 `statuses()`, `setStatus(id, statusId, version)`, `addStatus(input)`, `updateStatus(id, input)`, `orderStatuses(ids)`, `deleteStatus(id, moveTo)`를 더한다. 기존 export와 API 메서드는 화면을 바꾸는 Task 3에서 제거한다.
- `applicationStatusView(data, statuses)`는 `statusId`, `status`(이름), `statusColor`, `statusGroup`을 제공한다. 지운 상태 id처럼 목록에 없으면 이름 "상태 없음", 색 `gray`, 묶음 `not_started`로 보인다. Task 3에서 `applicationView`가 이 함수를 사용한다.
- `statusMenu(statuses)` → Dropdown 옵션: 묶음(시작 전·진행 중·종료)별 그룹에 상태를 순서대로 두고, 끝에 `{value: 'edit-statuses', label: '상태 편집'}`. 값은 상태 id 문자열이다.
- 상태 편집 뒤 다시 받을 쿼리를 정하는 순수 함수 `statusRefetchKeys(change)`: 추가·이름·색·묶음·순서 변경은 `statusesKey`와 `applicationsKey`, 옮기며 지우기는 여기에 열린 상세 쿼리(`['application']` 접두사)까지.

- [x] 새 테스트의 실패를 확인한다. 새 상태 API 요청, `applicationStatusView`의 이름·색·묶음과 목록에 없는 상태, `statusMenu`의 묶음 순서와 끝 항목, `statusRefetchKeys`를 검증한다.
- [x] 구현한다. `npm --prefix frontend test`와 `npm --prefix frontend run build` 통과 후 커밋한다.

## Task 3. 화면: 상태 칩, 묶음, 상태 편집 창

**파일** — `frontend/src/applications-query.js`, `frontend/test/applications-query.test.js`, `frontend/src/pages/Applications.jsx`(`StagePicker` → `StatusPicker`, 목록 묶음·필터, 상세), `frontend/src/use-applications.js`, `frontend/src/main.jsx`, `frontend/src/components/Dropdown.jsx`(칩 표시), `frontend/src/pages/Interviews.jsx`와 `frontend/src/interview-query.js` 및 면접 목록 테스트, 새 `frontend/src/components/{StatusChip,StatusEditor}.jsx`, 칩 색은 `career.css`의 변수로 둔다.

- 화면을 새 상태 함수로 연결한다. `applicationView(data, statuses)`에 새 상태 필드를 넣고 `stageLabel`·`progressFor`·`stageRemovalResets`·`stageOptions`·`outcomesKey`, 옛 `outcomes()`·`progress()`와 `postingRequests`의 진행 상태 요청을 지운다.
- 화면 문구: "지원 단계 수정" → "상태 수정", "현재 단계" → "상태", "지원 단계 필터" → "상태 필터", "전체 단계" → "전체 상태". 채용 절차 편집(**절차 수정**, 전형)은 그대로다. 상세의 채용 절차를 저장할 때 상태를 바꾸지 않는다.
- 상태는 목록·상세·메뉴 어디서나 색 칩(`StatusChip`)으로 보인다.
- 지원 현황 상단 묶음은 **전체 / 시작 전 / 진행 중 / 종료**로 센다. 상태 필터는 상태 id로 거른다.
- `StatusPicker`는 `statusMenu`를 쓴다. **상태 편집**을 고르면 요청을 보내지 않고 편집 창을 연다. 저장이 실패하면 서버 값으로 되돌리는 동작은 그대로다.
- 편집 창(제목 "상태"): 묶음별로 상태를 보인다. 행마다 색 칩(누르면 색 목록), 이름 입력(Enter 또는 칸을 벗어나면 저장), 묶음 선택, 위로·아래로, 삭제 아이콘. 묶음마다 아래에 **추가**를 둔다. 비운 채로 벗어나면 만들지 않는다. 쓰는 지원 건이 있는 상태를 지우면 "지원 건 N개를 옮길 상태"를 고르는 작은 창을 띄운다. 동작마다 바로 API를 부르고 `statusRefetchKeys`대로 다시 받는다. 쓰는 상태를 옮기며 삭제한 탭은, 상세 재조회에서 이동으로 오른 버전을 확인하면 해당 지원 건의 저장 순서에도 반영한다. 오류는 창 안에 보이고 입력한 이름은 남긴다.
- 면접 준비 목록에는 면접 일정이나 예상 질문이 있는 지원 건만 자동으로 표시한다. **면접 추가**로 일정을 직접 넣을 수 있다.

- [x] 면접 준비 목록의 노출 조건, `applicationView`의 새 상태 필드, 공고 수정에서 진행 상태 요청이 빠지는 동작에 대한 테스트를 먼저 바꿔 실패를 확인한다.
- [x] `npm --prefix frontend test`와 `npm --prefix frontend run build` 통과 후 커밋한다.

## Task 4. 개발 DB 초기화와 브라우저 확인

**시작 전에 사용자에게 개발 DB 초기화 동의를 받는다.**

- [x] 동의를 받아 개발 PostgreSQL을 초기화하고 기본 상태 목록과 개발 예시 4건의 상태를 확인한다.
- [x] 개발 계정 브라우저에서 위 "리뷰에서 확인할 조건"을 차례로 확인한다. 상태 칩 색이 목록·상세·메뉴에서 같다. 키보드만으로 상태 고르기와 편집 창의 이름 고치기·삭제가 된다.

## Task 5. 문서

- [x] [제품 기획](../../planning/01-product-plan.md)의 현재 구현과 공유용 [index.html](../../planning/index.html), [프론트 가이드](../../../frontend/README.md)·[백엔드 가이드](../../../backend/README.md)의 지원 결과 설명, [설계 원문](../../planning/15-server-source-frontend.md#서버에-없는-데이터)의 결과 선택지 줄, [DBML](../../planning/posting-reference-proposal.dbml)을 고친다. "지원 단계", "현재 단계", "현재 전형", "결과 선택지", "outcome", "progress", "최종 합격"으로 검색해 남은 설명을 고친다.
- [x] 검증 결과를 의사결정 로그에 남기고 커밋한다.
