# 서버를 원본으로 바꾸기 2단계 구현 계획

> 실행자는 `superpowers:executing-plans` 또는 `superpowers:subagent-driven-development`로 작업별 체크박스를 진행한다.

**목표** — 사용자가 일정, 면접 질문·답변, 연습 기록, 녹음을 저장하면 다른 브라우저에서 같은 계정으로 열어 확인할 수 있다. 면접 준비 화면에서는 제출본 자소서를 보면서 예상 질문을 쓴다.

**구조** — 일정은 사용자별 목록 하나를 공유하고, 면접은 목록 요약과 지원 건별 편집 상세를 나눈다. 지원 건의 화면 주소는 기존 로컬 ID를 유지하고 API 경계에서 `application.server.id`를 사용한다. 같은 자료의 변경은 편집을 시작한 버전부터 순서대로 보낸다.

**기술** — Spring MVC·JdbcClient·PostgreSQL·MockMvc, React·TanStack Query 5·node:test. [설계 원문](../../planning/15-server-source-frontend.md) · [1단계 계획](2026-12-04-server-source-stage1.md)

## 공통 기준

- 구현 전 해당 작업의 테스트를 먼저 실행한다. 실패 이유가 기대한 동작 차이인지 확인하고 명령과 출력을 기록한다. 구현 후 같은 명령을 다시 실행한다. JUnit에는 한국어 `@DisplayName`, node:test에는 사용자가 관찰할 수 있는 결과를 적는다.
- 1단계의 `serverRequest`, 쿼리 클라이언트, 저장 대기열, `ServerState`를 재사용한다. 조회 실패에는 **다시 시도**, 버전 충돌에는 **다른 곳에서 바뀌었어요**와 **다시 불러오기**를 제공한다. 일반 저장 실패에는 입력과 재시도 수단을 남긴다.
- **브라우저 저장소를 쓰지 않는다.** 일정·면접·녹음은 서버와 화면 메모리(쿼리 캐시, 컴포넌트 상태)에만 둔다. 브라우저에 남은 기존 일정(`store.scheduleItems`, `scheduleSync`), 면접 동기화 메타데이터, IndexedDB 녹음(`interview-audio/…`)은 읽지도 올리지도 지우지도 않는다. 배포 전이라 옮길 사용자 데이터가 없다. 4단계에서 브라우저 작업공간과 함께 걷어낸다.
- 로그인 전환 시 이전 계정의 캐시, 지연된 응답, 저장 타이머가 새 계정의 데이터를 표시하거나 수정할 수 없게 한다.
- 2단계 동안 지원 건은 기존 동기화로 돈다. 지원 건 삭제를 서버에 보낸 뒤에는 `['schedule-items']`와 `['interviews']`를 무효화한다(서버가 `ON DELETE CASCADE`로 일정·면접을 지운다). 화면은 브라우저 사본에 없는 `applicationId`의 일정·면접을 보이지 않는다.
- 코드 경로는 저장소 루트 기준이다. 아래 Java 파일은 `backend/src/main/java/com/janovel/domain/`, JUnit 파일은 `backend/src/test/java/com/janovel/domain/` 아래에 있다. Gradle 명령만 `backend/`에서 실행한다.
- 작업별 커밋 전에 staged diff와 검증 결과를 확인한다. 커밋 메시지에는 공동 작성자 줄을 넣지 않는다.

## 리뷰에서 확인할 조건

| 조건 | 확인할 결과 | 작업 |
|---|---|---|
| 한 탭에서 고친 일정을 다른 탭에서 삭제하거나 삭제 직후 예전 편집을 저장한다 | 최신 항목을 지우거나 삭제된 항목을 되살릴 수 없다. 버전 없이 보낸 저장·삭제도 거절된다 | 1·2B |
| 반복 일정 두 개를 연달아 체크하고 한 요청만 실패한다 | 실패한 회차만 되돌리고 다른 항목의 성공 결과는 보인다 | 2A |
| 일정이 있는 지원 건을 삭제한다 | 달력·체크리스트·면접 목록에서 그 지원 건의 일정과 면접이 사라진다 | 2B·6 |
| 질문 2개와 기록 3개가 한 지원 건에 있고 다른 계정에도 기록이 있다 | 요약에는 내 질문 2개·기록 3개만 나오고 지원 건당 상세 요청이 없다 | 3·6 |
| 답변 입력 도중 다른 탭 저장과 창 포커스 복귀가 겹친다 | 입력과 처음 읽은 버전을 보존하며 충돌 시 사용자가 다시 불러온다 | 4 |
| 자소서 칸을 연 채로 **+ 질문**을 눌러 질문을 쓴다 | 자소서가 가려지지 않고, 빈 질문은 서버에 보내지 않는다 | 5 |
| 제출본을 하나도 지정하지 않은 지원 건의 면접 준비를 연다 | "참고할 제출본이 설정되지 않았어요"와 **제출본 설정하러 가기**가 보인다 | 5 |
| 새 질문의 저장이 늦거나 녹음 전송이 실패한다 | 질문을 먼저 저장하며 녹음 파일은 같은 화면에서 재전송할 수 있다 | 7 |

## Task 1. 일정의 조건부 수정·삭제

**파일** — `schedule/api/ScheduleItemController.java`, `schedule/app/ScheduleItems.java`, `schedule/api/ScheduleItemControllerTests.java`.

- [x] MockMvc 테스트를 쓴다.
  - 버전 0 생성 → 1, 같은 ID로 다시 버전 0 → 409 `SCHEDULE_CONFLICT`(기존 행의 지원 건이 달라도 409), 1 → 2 수정.
  - 버전 1을 읽은 뒤 2로 수정한다. 버전 1로 DELETE하면 409이고 GET 결과가 버전 2다. 버전 2로 삭제한 뒤 버전 2로 PUT하면 409이고 목록이 비어 있다.
  - 다른 사용자의 같은 clientId, 헤더 없는 DELETE의 204, 잘못된 헤더의 400.
- [x] `./gradlew test --tests '*ScheduleItemControllerTests'` 실행. 기존 DELETE가 버전을 읽지 않아 204가 나오고, 버전을 준 PUT이 지운 행을 다시 삽입하는 실패를 확인한다.
- [x] `DELETE /api/schedule-items/{clientId}`에 선택적 `If-Match`를 받아 소유자·clientId·버전을 같은 DELETE의 조건으로 쓴다. 조건을 준 삭제가 0건이면 409다.
- [x] PUT의 `If-Match`가 0이면 INSERT만(같은 ID가 있으면 409), 양수면 그 버전의 기존 행만 UPDATE한다. 헤더 생략 시 지금의 upsert와 지원 건 고정 규칙을 그대로 둔다. Task 2B 전까지 기존 동기화가 헤더 없이 만들기 때문이며, Task 2B에서 필수로 바꾼다. OpenAPI에 조건과 응답을 반영한다.
- [x] 테스트 통과 후 `fix: 일정 수정과 삭제에서 읽어 둔 버전 확인`으로 커밋한다.

## Task 2A. 일정 조회·저장 도우미

**파일** — 새 `frontend/src/schedule-query.js`, `frontend/test/schedule-query.test.js`. 화면은 아직 바꾸지 않는다.

**만드는 것** — `scheduleApi(send)`: `list() → ScheduleItemView[]`, `save(clientId, body, version) → ScheduleItemView`(version 0은 생성), `remove(clientId, version) → void`. 쿼리 키 `['schedule-items']`. 기존 `schedule-sync.js`의 변환(`scheduleBody`·`eventBody`·`scheduleFromView`·`eventFromView`)을 이 모듈로 옮기고, 화면용 목록에서 브라우저 사본에 없는 지원 건의 일정을 빼는 함수를 둔다.

- [x] 요청을 기록하는 가짜 서버로 테스트를 쓴다.
  - 목록 1회, 개인 일정의 `applicationId=null`, 지원 건 일정의 숫자 ID, 날짜 미정, 시간·색·반복 종료일·완료/건너뛴 회차의 왕복.
  - 지원 건 서버 번호가 아직 없으면 요청 0회.
  - 연속 체크가 앞 응답 버전을 쓰고, 한 항목의 저장 실패가 다른 항목의 완료를 되돌리지 않는다.
  - 브라우저 사본에 없는 지원 건의 일정은 화면용 목록에서 빠진다.
- [x] `node --test frontend/test/schedule-query.test.js`에서 새 모듈이 없어 실패하는지 확인한다.
- [x] 구현한다. 체크는 clientId별로 직렬화하고 실패 시 그 항목만 되돌린다.
- [x] 테스트 통과 후 `feat: 일정 서버 조회·저장 도우미 추가`로 커밋한다.

## Task 2B. 일정이 보이는 모든 화면을 일정 API에 연결

**파일** — `frontend/src/schedule.js`, `frontend/src/pages/{Schedule,Applications,Interviews}.jsx`, `frontend/src/main.jsx`, `frontend/src/use-server-sync.js`, `frontend/src/schedule-sync.js` 및 해당 테스트. Applications의 일정 계산 함수를 쓰는 다른 호출부(대시보드 등)도 같은 데이터를 받게 한다. 백엔드 `schedule/api/ScheduleItemController.java`, `schedule/api/ScheduleItemControllerTests.java`.

**쓰는 것** — Task 2A의 `scheduleApi`와 `['schedule-items']`.

- [x] 폼을 열 때의 버전과 처음 만든 ID를 재시도까지 유지한다. 삭제·수정 성공 후 다시 받는다. 실패한 폼은 닫지 않는다.
- [x] 달력·체크리스트·지원 건 목록/상세·면접 추가를 같은 쓰기 경로로 연결한다. 지원 건 일정은 서버 applicationId로 고르고, 지원 마감은 지원 건 마감에서 만든 표시용 항목으로 둔다(마감 편집은 기존 지원 건 저장 경로). 기존 일정의 지원 건은 바꾸지 않는다. 지원 건 서버 번호가 생길 때까지 입력을 유지한다. 지원 건 삭제가 서버에 반영되면 `['schedule-items']`를 무효화한다.
- [x] 같은 커밋에서 useServerSync의 일정 pull/push·충돌 처리와 main의 일정 사본 쓰기를 없앤다. 남은 유효한 테스트를 `schedule-query.test.js`로 옮기고 `schedule-sync.js`와 전용 테스트를 지운다.
- [x] 헤더 없이 일정을 고치는 호출이 없어졌으므로 `If-Match`를 필수로 바꾼다. MockMvc 테스트에 헤더 없는 PUT·DELETE가 400 `INVALID_VERSION`이고 행이 그대로인지를 더한다(Task 1의 "헤더 없는 DELETE 204" 기대를 이 기대로 바꾼다). `ScheduleItems`의 `expected == null`은 개발 계정 예시(`DevSeed`)가 쓰므로 서비스에는 남긴다. OpenAPI 설명의 "생략하면 확인하지 않는다"를 고친다.
- [x] `node --test frontend/test/schedule-query.test.js frontend/test/schedule.test.js frontend/test/server-sync.test.js`, `./gradlew test --tests '*ScheduleItemControllerTests'`, 프론트 빌드 통과 후 `feat: 일정 화면에서 서버 일정을 직접 조회하고 저장`으로 커밋한다.

## Task 3. 내 면접 목록 요약 API

**파일** — 새 `interview/api/InterviewListController.java`, `interview/dto/InterviewSummary.java`, `interview/api/InterviewListControllerTests.java`. 조회는 기존 `interview/app/InterviewPreparations.java`에 더한다.

- [x] MockMvc로 미인증 401, 빈 계정 200과 빈 배열, 다른 사용자 제외를 확인한다. 면접 준비가 없는 지원 건과 질문 2개·연습 기록 3개가 있는 지원 건을 함께 만들어 질문 수, 기록 순서와 필드를 검증한다.
- [x] `./gradlew test --tests '*InterviewListControllerTests'` 실행. 인증된 GET이 아직 200이 아닌지 확인한다.
- [x] `GET /api/interviews`는 내 지원 건별로 `{applicationId, questionCount, records: [{id, createdAt, duration, mode}]}`를 준다. 준비가 없으면 0과 빈 배열이다. 기록은 최신순, 같은 시각이면 저장된 순서다. 최근 연습 시각과 기록 수는 화면이 records에서 구한다.
- [x] `applications.user_id`를 조건으로 질문 수 집계와 기록 목록을 각각 한 번에 조회해 applicationId로 묶는다. 질문과 기록을 조인하지 않고, 질문·답변·메모 본문은 담지 않는다. 기존 컨트롤러처럼 인증, no-store, 응답 스키마를 명시한다.
- [x] 위 명령과 `./gradlew test --tests '*InterviewControllerTests'` 통과 후 `feat: 내 면접 준비와 연습 기록 요약 조회`로 커밋한다.

## Task 4. 면접 편집·연습을 지원 건별 상세 API에 연결

**파일** — 새 `frontend/src/interview-query.js`, `frontend/test/interview-query.test.js`. 기존 `frontend/src/save-queue.js`, `frontend/test/save-queue.test.js`, `frontend/src/pages/{Interviews,InterviewPractice}.jsx`, `frontend/src/components/InterviewSetup.jsx`, `frontend/src/main.jsx`, `frontend/src/use-server-sync.js`, `frontend/src/recording-api.js`.

**바꾸는 것** — `createSaveQueue(save, {version} = {})`: 첫 저장에 `version`을 넘긴다. 저장이 409로 실패하면 대기 입력을 남긴 채 멈추고, 그 뒤 `push`는 보내지 않고 같은 충돌 오류로 끝난다. `reset(version)`은 대기 입력과 멈춤을 지우고 다음 저장의 버전을 정한다. 기존 호출(`createSaveQueue(save)`)은 그대로 동작한다.

**만드는 것** — 쿼리 키 `['interview', serverApplicationId]`, `interviewApi(send)`: `get(serverApplicationId) → InterviewPreparationView`, `save(serverApplicationId, body, version) → InterviewPreparationView`.

- [x] save-queue 테스트: 시작 버전 4가 첫 저장에 쓰이고 다음은 5다. 409 뒤 `push`가 save를 부르지 않는다. `reset(7)` 뒤 저장은 7로 나간다.
- [x] interview-query 테스트: 버전 4에서 답변 A 저장 중 B·C 입력 → A와 C만 전송, `If-Match`는 4·5. 포커스 재조회가 5를 반환해도 편집 중인 답변은 그대로다. 일반 실패 후 마지막 입력 재시도, 질문 전환 직전 입력 보존, 연습 종료를 두 번 눌러도 같은 기록 하나만 저장된다.
- [x] `node --test frontend/test/save-queue.test.js frontend/test/interview-query.test.js`로 실패를 확인한다.
- [x] 질문·참고 내용·답변·연습 기록·메모를 기존 DTO 전체로 PUT한다. `source`는 받은 값 그대로 보낸다. `hasRecording`은 읽기 전용이다. 처음 작성하는 면접은 버전 0부터 시작한다. 늦은 응답이 더 최근 입력을 덮지 않게 한다.
- [x] 답변·메모는 입력이 멎으면 저장하고, 질문 변경·연습 시작·기록 보기로 이동할 때 마지막 입력을 대기열에 넣는다. **다시 불러오기** 뒤에는 `reset`으로 새 응답부터 편집한다. 연습 종료는 같은 기록 ID로 재시도하고 서버 성공 후 기록 화면을 연다.
- [x] 자료 기반 연습은 지정한 제출본(`designatedSubmissionAnswers`)을 쓰고, 제출본이 없으면 연습 설정의 **현재 작성본 추가**로 고른다. `application.submissions` 묶음과 `selectedSource`를 쓰지 않는다. 진행 중인 연습의 질문 순서는 시작할 때 정한다.
- [x] 면접 push를 끈다. 목록은 Task 6 전까지 기존 pull로 그리므로, 이 커밋과 Task 6 사이에는 새로 저장한 기록이 목록에 늦게 보일 수 있다. 녹음의 질문 존재 확인은 이 작업의 `flush()`와 저장된 상세 응답으로 잇는다. 지원 건 서버 번호가 없으면 저장하지 않는다.
- [x] 위 명령과 `node --test frontend/test/interview.test.js`, 프론트 빌드를 통과시켜 `feat: 면접 질문과 연습 기록을 서버에 직접 저장`으로 커밋한다.

**검증 기록 (Task 1~4 중간 완료)** — 백엔드 전체 311개, 프론트 전체 299개와 빌드 통과. 독립 리뷰 4건 처리와 실패→통과 기록은 [의사결정 로그](../../DECISION_LOG.md)에 남겼다. 이 문장은 Task 4 종료 당시 중간 기록이다. 이후 사용자 지시로 Task 5~8을 이어서 진행했다. 공통 조건을 지키기 위한 녹음 화면의 IndexedDB 제거는 Task 4에 포함했고, Task 7의 나머지 정리·검증은 남긴다.

## Task 5. 면접 준비 화면을 팝업 없는 세 칸으로

**파일** — `frontend/src/pages/Interviews.jsx`, `frontend/src/career.css`, `frontend/src/interview.js`, `frontend/test/interview.test.js`.

**배치** — 예상 질문 탭: 질문 목록 | 선택한 질문 | 자소서.
```
[질문 목록 ] [선택한 질문              ] [자소서 ✕      ]
 01 …         질문 [              ]       채용 공고 · 회사
 02 …         참고 [              ]       문항 1 · 제목
 + 질문       답변 [              ] 녹음   본문 전체
              삭제
```

**만드는 것** (`interview.js`)
- `addQuestionFromDraft(interview, draft) → interview | null`: `draft.prompt.trim()`이 비면 null, 아니면 `{id: uid('question'), prompt, basis, answer: draft.answer || ''}`를 끝에 붙인다.
- `materialAnswers(application) → [{questionId, number, title, label, text}]`: 지정한 제출본이 있는 문항만, 문항 순서대로.

- [x] 테스트: 공백만 쓴 새 질문은 null, 질문을 쓰면 끝에 붙는다. 제출본이 문항 1·3에만 있으면 `materialAnswers`가 번호 1·3과 본문 전체를 순서대로 준다. 제출본이 없으면 빈 배열이다.
- [x] `node --test frontend/test/interview.test.js`로 실패를 확인한다.
- [x] 두 함수를 구현한다.
- [x] 화면을 바꾼다.
  - **+ 질문**은 가운데 칸에 빈 질문을 연다. 질문을 쓰면 `addQuestionFromDraft`로 목록에 생기고 Task 4의 저장 대기열로 간다. `QuestionDialog`와 **편집** 버튼을 없앤다.
  - 가운데 칸에서 질문·참고 내용·답변을 바로 고친다. 삭제는 확인 창을 남긴다.
  - **자료** 버튼은 자소서 칸을 열고 닫는다. 처음에는 열려 있고 상태는 컴포넌트에만 둔다. 질문의 참고 내용을 누르면 칸이 열린다.
  - 자소서 칸은 `materialAnswers`의 본문 전체를 읽기 전용으로 보인다. 위에 채용 공고 링크(`/application/<id>`)를 둔다. 비어 있으면 "참고할 제출본이 설정되지 않았어요"와 **제출본 설정하러 가기**(`/submissions/<id>`)를 보인다.
  - 너비 1120px 이하(`career.css`에 있는 기준)에서는 자소서 칸을 열면 가운데 칸 자리를 대신한다. 760px 이하에서 칸을 한 줄로 쌓는 기존 규칙은 그대로 둔다.
  - `Materials` 팝업, **변경**, 연습 기준 창을 지운다. 면접 목록의 표시 조건에서 `application.submissions.length`를 뺀다.
- [x] 위 명령과 프론트 빌드를 통과시켜 `feat: 면접 준비에서 자소서를 보며 예상 질문 쓰기`로 커밋한다.

## Task 6. 면접 목록 전환과 브라우저 예시 진입점 정리

**파일** — `frontend/src/interview-query.js`, `frontend/src/pages/Interviews.jsx`, `frontend/src/main.jsx`, `frontend/src/{use-server-sync,server-sync,interview-sync,interview,comparison-sample}.js` 및 관련 테스트. 새 `frontend/test/interview-list.test.js`.

- [x] 지원 건 1개와 20개에서 목록 GET이 각각 1회이고 면접 상세 GET이 0회인지 검사한다. 준비 카드의 예정·날짜 미정 일정, 최근 연습 3건, 전체 기록 정렬, 기록 상세 링크, 삭제한 지원 건 제외를 검증한다. 서버 예시 질문이 그대로 보이고 두 sample URL로 로그인해도 지원 건·문항 개수와 저장 요청 수가 늘지 않아야 한다.
- [x] `node --test frontend/test/interview-list.test.js` 실행. 기존 목록이 지원 건마다 면접을 받는 경로를 실패로 확인한다.
- [x] 준비 목록과 기록 탭은 `['interviews']` 요약으로 그린다. 면접 추가는 기존 지원 건 선택과 Task 2B의 일정 저장을 쓴다. `?tab=records&application=…&record=…`로 특정 기록을 열 때만 그 지원 건의 상세를 읽는다. Task 4의 상세 저장 성공과 지원 건 삭제 반영 때 요약 캐시를 무효화한다.
- [x] 목록 pull·동기화 메타데이터 병합·storage 이벤트의 면접 쓰기를 걷어낸다. 남은 지원 건 동기화의 잠금·충돌·삭제 처리는 보존한다. `?sample=comparison`과 `?sample=monolab-comparison`의 자동 생성을 없앤다. 개발용 예시 JSON 생성과 테스트가 쓰는 데이터 함수는 남긴다.
- [x] 헤더 없이 면접 준비를 고치는 호출이 없어졌으므로 `PUT /api/applications/{id}/interview`의 `If-Match`를 필수로 바꾼다. `InterviewControllerTests`에 헤더 없는 PUT이 400 `INVALID_VERSION`이고 저장된 내용이 그대로인지를 더한다. `InterviewPreparations.save`의 `expected == null`은 `DevSeed`가 쓰므로 서비스에는 남긴다. OpenAPI 설명을 고친다.
- [x] interview-sync에 남은 호출을 찾아 대체한 뒤 모듈과 전용 테스트를 지운다. 위 명령과 `./gradlew test --tests '*InterviewControllerTests'`, `node --test frontend/test/server-sync.test.js frontend/test/root-state.test.js`, 빌드 통과 후 `refactor: 면접 목록을 요약 조회로 전환하고 예시 생성 경로 제거`로 커밋한다.

## Task 7. 질문 저장 후 녹음 업로드·재생

**파일** — `frontend/src/recording-api.js`, `frontend/src/components/AnswerRecording.jsx`, `frontend/src/pages/Interviews.jsx`, `frontend/test/recording-api.test.js`. 기존 `interview/api/InterviewRecordingController.java`의 파일 API를 쓴다.

- [x] 질문 저장 Promise가 끝나기 전 업로드 0회, 저장 성공 후 1회, 409면 업로드 0회를 검증한다. 업로드 한 번 실패 후 같은 Blob으로 재시도해 성공한다. IndexedDB 함수(`putAttachment`·`getAttachment`·`deleteAttachment`)는 한 번도 불리지 않는다.
- [x] `node --test frontend/test/recording-api.test.js`에서 지금의 업로드 실패 경로가 IndexedDB에 파일을 쓰는 실패를 확인한다.
- [x] 녹음 파일과 재시도 상태는 컴포넌트 상태에만 둔다. `flush()` 후 서버 응답에 그 질문이 있을 때만 업로드한다. 성공하면 상세의 녹음 여부를 갱신하고, 재생은 만료 시 다시 받은 서명 URL로 한다. 길이는 오디오 메타데이터로 읽는다. 녹음 삭제와 질문 삭제 후 다시 열기도 확인한다.
- [x] `AnswerRecording`의 브라우저 저장 모드(서버 없이 IndexedDB에 두는 경로)와 `recordingKey`를 지운다. 지원 건 서버 번호가 없으면 녹음 버튼을 막는다.
- [x] 위 명령과 `./gradlew test --tests '*InterviewRecordingControllerTests'` 통과 후 `feat: 질문 저장 뒤 녹음 업로드와 재시도 연결`로 커밋한다.

## Task 8. 브라우저 검증과 문서 반영

- [x] 쓰기 검증은 공유 개발 DB와 분리한 테스트 DB·파일 저장소에서 한다. 기존 compose 실행 상태를 기록하고 이번에 시작한 서비스만 종료한다. 볼륨 삭제와 공유 DB 초기화는 하지 않는다. local 백엔드의 `JANOVEL_AUTH_ALLOWED_ORIGINS`에 `http://127.0.0.1:5174`를 넣고 MinIO 키는 출력하지 않는다. 프론트는 frontend에서 `npx vite --host 127.0.0.1 --port 5174 --strictPort`로 실행한다.
- [x] 격리된 브라우저 컨텍스트 A·B에서 같은 계정으로 로그인한다. A에서 일정을 추가하고 B에서 조회·수정한다. A에서 예전 버전으로 수정·삭제해 409 안내를 확인하고 다시 불러온다. 면접 답변·연습 기록·메모도 같은 순서로 확인한다. 통신 차단으로 조회 실패와 저장 실패를 각각 재현하고 재시도 후 서버 값을 확인한다. 일정이 있는 지원 건을 지운 뒤 달력·면접 목록에서 사라지는지 본다.
- [x] 면접 준비 화면에서 자소서 칸을 연 채로 질문을 추가·수정·삭제하고, 팝업 없이 자소서가 계속 보이는지 본다. 제출본이 없는 지원 건에서 안내와 **제출본 설정하러 가기**를 누른다. 좁은 창에서 칸 전환을 확인한다.
- [x] 새 질문을 만든 직후 녹음해 질문 PUT 성공 → 녹음 PUT 순서를 확인한다. 녹음 PUT만 실패시켜 같은 화면에서 재시도한 뒤 B에서 재생한다. 준비 목록과 기록 탭을 열어 면접 목록 GET 1회·상세 GET 0회를 차가운 캐시에서 확인한다. Swagger UI에서 목록·일정의 응답과 오류 설명을 확인한다.
- [x] 두 sample URL을 직접 열어 중복 생성이 없는지, 모노랩 비교 문항·솔빛테크 면접이 개발 계정에서 열리는지 확인한다. 이전 계정에서 지연된 응답을 둔 채 로그아웃하고 다른 계정으로 로그인해 캐시·저장이 섞이지 않는지 본다.
- [x] 제품 기획의 현재 구현과 면접 준비 설명, 해당 실행 가이드, 의사결정 로그에 실제 확인한 결과와 남은 항목을 반영한다. `rg -n 'schedule-sync|interview-sync|sample=comparison|sample=monolab-comparison|연습 기준|면접 목록|녹음|IndexedDB' docs frontend/README.md backend/README.md AGENTS.md`로 현재 설명과 과거 기록을 구별한다.
- [x] `cd backend && ./gradlew test`, 루트의 `npm --prefix frontend test`, `npm --prefix frontend run build`를 모두 실행한다. 명령, 최종 개수, 브라우저 결과를 기록하고 `docs: 일정과 면접 서버 전환 검증 결과 기록`으로 커밋한다.
