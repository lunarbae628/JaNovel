# 서버를 원본으로 바꾸기 4단계 구현 계획

> 서버 원본 전환 4단계의 실행 기록이다. 이후 문항 대화의 보관 방식은 [내 경험 개편과 AI 채팅](2026-12-08-janovel-ai-chat.md)에서 바뀌었다. 공고 상세의 편집·저장 방식은 [프론트 가이드](../../../frontend/README.md)를 따른다. 결과 선택지와 진행 상태 경로는 당시 계약이며, 현재 규칙과 API는 [지원 상태 개편 계획](2026-12-06-application-status.md)을 따른다.

> 실행자는 `superpowers:executing-plans` 또는 `superpowers:subagent-driven-development`로 작업별 체크박스를 진행한다.

**목표** — 지원 건·문항·공고 확인 화면이 서버를 바로 읽고 쓴다. 브라우저 작업공간(`store`, localStorage)과 동기화 모듈을 없앤다. 다른 브라우저에서 같은 계정으로 열면 지원 건, 지원 결과, 공고 이미지가 같게 보인다.

**구조** — 목록은 `GET /api/applications` 한 번, 상세는 `GET /api/applications/{id}`로 받아 쿼리 캐시에 둔다. 변환 함수 하나가 서버 응답을 지금 화면이 쓰는 지원 건 모양으로 바꾼다. 저장은 화면 동작마다 해당 API를 부르고, 같은 지원 건의 저장은 한 줄로 세워 앞 응답의 버전으로 다음 `If-Match`를 보낸다. 화면 주소와 쿼리 키는 서버 id를 쓴다.

**기술** — Spring Boot·JPA·JdbcClient·PostgreSQL·MockMvc, React·TanStack Query 5·node:test. [설계 원문](../../planning/15-server-source-frontend.md#4-지원-건문항공고-확인) · [3단계 계획](2026-12-05-server-source-stage3.md)

## 공통 기준

- 구현 전 해당 작업의 테스트를 먼저 실행해 기대한 이유로 실패하는지 확인하고, 구현 후 같은 명령을 다시 실행한다. JUnit에는 한국어 `@DisplayName`, node:test에는 사용자가 관찰할 수 있는 결과를 적는다.
- **AI 채팅 대화는 화면 메모리에만 둔다.** 회사 문항과 공통 자소서 문항 모두 서버 문항 id를 키로 계정별 메모리에 둔다. 새로고침하거나 로그아웃하면 사라진다. 대화를 서버에 저장하는 일은 JaNovel AI·기기 연결 설계 때 정한다.
- **브라우저 저장소.** 로그인 계정의 지원 건·문항·공고 이미지는 서버와 화면 메모리에만 둔다. 남기는 것은 화면 설정(작성 화면 양쪽 패널 너비, 최근 연 지원 건 id 두 개)과 3단계의 작성 중인 글 복구용 사본뿐이다. 옛 작업공간(`janovel.frontend.v1*`)과 IndexedDB `janovel-attachments`는 읽지 않고 지운다. 그 안의 데이터는 옮기지 않는다.
- **과도기 호환을 만들지 않는다.** 작업 사이에 아직 바꾸지 않은 화면이 깨져도 된다. 각 작업이 끝날 때 `npm --prefix frontend test`와 `./gradlew test`는 통과해야 한다.
- 조회 실패에는 `ServerState`와 **다시 시도**, 지원 건 저장의 409에는 "다른 곳에서 바뀌었어요"와 **다시 불러오기**를 보인다. 저장이 실패해도 입력한 값은 화면에 남긴다.
- 화면 모양과 문구는 그대로 둔다. 예외는 아래 Task 5의 **최근 작성** 카드(스냅샷 수 대신 직무)와 이미지 업로드 실패 안내다.
- V1을 직접 고치고 [DBML](../../planning/posting-reference-proposal.dbml)도 맞춘다. 자동 테스트는 Testcontainers를 쓴다. **개발 DB 초기화는 사용자 동의를 받은 뒤에만 한다**(Task 7 시작 전에 묻는다). 지워질 데이터는 개발 DB의 모든 지원 건·작성 이력·일정·면접·녹음 파일 기록이다.
- 코드 경로는 저장소 루트 기준이다. Java 파일은 `backend/src/main/java/com/janovel/domain/`, JUnit 파일은 `backend/src/test/java/com/janovel/domain/` 아래에 있다. Gradle 명령만 `backend/`에서 실행한다.
- 작업마다 의사결정 로그에 기록하고, 커밋 전에 staged diff와 검증 결과를 확인한다. 커밋 메시지에 공동 작성자 줄을 넣지 않는다.

## 리뷰에서 확인할 조건

| 조건 | 확인할 결과 | 작업 |
|---|---|---|
| 상세에서 공고 항목을 빠르게 입력하면서 지원 단계도 바꾼다 | 요청이 하나씩 나가고 내 저장끼리 409가 나지 않는다. 마지막 입력이 서버에 남는다 | 3·4 |
| 탭 B에서 지원 건을 고친 뒤 탭 A에서 같은 지원 건을 고친다 | 탭 A는 "다른 곳에서 바뀌었어요"와 **다시 불러오기**를 보고, 입력한 값은 화면에 남는다 | 3·4 |
| 채용 절차에서 전형 이름을 바꾸거나 현재 전형을 지운다 | 이름만 바꾼 전형은 id와 현재 전형 선택이 유지된다. 현재 전형을 지우면 단계가 **관심**이 된다 | 3·4 |
| 이미지로 공고를 등록했는데 이미지 올리기가 실패한다 | 지원 건은 한 번만 만들어지고, 상세에 "공고 이미지를 올리지 못했어요"가 보인다 | 2·5 |
| 처음 쓰는 계정에서 두 탭이 지원 결과 선택지를 동시에 받는다 | 기본 선택지 3개만 생긴다 | 1 |
| 지원 건이 많은 계정으로 지원 현황·일정·면접 목록을 연다 | 지원 건 수와 상관없이 목록 1번, 결과 선택지 1번, 일정 1번, 면접 요약 1번만 요청한다 | 1·4 |
| 지원 건을 지운다 | 일정·면접 목록에서 사라지고, 공고 이미지와 녹음 파일에 삭제 요청이 남는다 | 2·4 |

## Task 1. 지원 결과 선택지와 목록 요약

**파일** — 새 `application/app/OutcomeOptions.java`·`application/api/ApplicationOutcomeController.java`·`application/dto/ApplicationOutcome.java`. 기존 `application/dto/{ApplicationProgress,ApplicationSummary,ApplicationDetail}.java`, `application/app/ApplicationService.java`, `application/entity/Application.java`, `application/dao/ApplicationStageRepository.java`, `writing/dao/EssayQuestionRepository.java`, `application/exception/ApplicationErrorCode.java`. 테스트는 새 `application/api/ApplicationOutcomeControllerTests`와 기존 `application/api/{ApplicationControllerTests,ApplicationVersionControllerTests}`.

**지원 결과 선택지** — 스키마는 그대로다(`application_outcome_options`, `applications.outcome_option_id`). 화면에 선택지 관리 기능이 없으므로 조회만 연다. 추가·이름 변경·보관 API는 화면이 생길 때 만든다.
- `OutcomeOptions.list(long userId) → List<ApplicationOutcome>`: 사용자의 선택지가 하나도 없으면 기본 3개(`최종 합격`·`불합격`·`지원 취소`, position 1~3, color `null`)를 넣고, 보관하지 않은 선택지를 position 순으로 준다. 동시에 처음 받아도 3개만 생기게 `users` 행을 `FOR UPDATE`로 잠근 뒤 확인하고 넣는다.
- `GET /api/application-outcomes` → `List<ApplicationOutcome(long id, String name)>`. 모든 프로필에서 연다.
- `ApplicationProgress`에 `Long outcomeOptionId`(`StrictId`)를 더한다. `status`가 `closed`일 때만 값을 받고 `null`이면 결과 미지정이다. 남의 선택지나 보관한 선택지, `closed`가 아닌데 값이 있으면 400 `OUTCOME_MISMATCH`. `closed`가 아닌 상태로 바꾸면 지금처럼 `outcomeOptionId`를 지운다.
- `ApplicationDetail`에 `Long outcomeOptionId`를 더한다.

**목록 요약** — 지원 현황·일정·면접 목록과 사이드바는 목록 응답 하나로 그린다. `ApplicationSummary`에 다음을 더한다. 쿼리 수가 지원 건 수와 상관없도록 전형과 문항 수는 사용자 단위 쿼리 한 번씩으로 읽는다.
- `Long currentStageId`, `Long outcomeOptionId`, `List<ApplicationDetail.Stage> stages`(등록 순서), `int questionCount`.

- [x] `ApplicationOutcomeControllerTests`: 처음 받으면 기본 3개가 순서대로 오고 두 번 받아도 같은 id다. 다른 사용자의 선택지는 보이지 않는다. 두 스레드가 동시에 처음 받아도 행은 3개다.
- [x] `ApplicationVersionControllerTests`(또는 진행 상태 테스트가 있는 곳): `closed`와 내 선택지 → 상세의 `outcomeOptionId`, 남의 선택지·`interested`와 선택지 → 400 `OUTCOME_MISMATCH`, `closed`에서 `in_progress`로 바꾸면 `outcomeOptionId`가 `null`.
- [x] `ApplicationControllerTests`: 목록 항목에 `stages`·`currentStageId`·`outcomeOptionId`·`questionCount`가 온다. 지원 건 3개 목록이 1개 목록과 같은 수의 SQL을 쓴다(Hibernate 통계 또는 `JdbcClient` 호출 수로 확인).
- [x] 실패를 확인하고 구현한다. Swagger에 `@Operation`·`@ApiResponse`·`@Schema`를 단다.
- [x] `cd backend && ./gradlew test` 통과 후 커밋한다.

## Task 2. 공고 이미지를 파일 저장소에

**파일** — `backend/src/main/resources/db/migration/V1__initial_schema.sql`, `docs/planning/posting-reference-proposal.dbml`, `global/storage/FilePurpose.java`(전역 경로 `backend/src/main/java/com/janovel/global/`), 새 `application/app/PostingImages.java`·`application/api/ApplicationImageController.java`·`application/dto/PostingImageLink.java`. 기존 `application/entity/Application.java`, `application/dto/ApplicationDetail.java`, `application/app/ApplicationService.java`, `application/exception/ApplicationErrorCode.java`. 테스트는 새 `application/api/ApplicationImageControllerTests`와 `InitialSchemaTests`.

**스키마** — `applications.source_image_key text`를 `source_image_file_id uuid`로 바꾸고, `stored_files`를 만든 뒤에 `ALTER TABLE "applications" ADD FOREIGN KEY ("source_image_file_id") REFERENCES "stored_files" ("id") ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE`를 둔다. `FilePurpose.POSTING_IMAGE("posting_image")`를 더한다.

**API** — 녹음(`InterviewRecordings`)과 같은 흐름이다. 파일 행을 `uploading`으로 먼저 남기고, 올린 뒤 지원 건에 연결하면서 이전 파일에 삭제 요청을 남긴다. 이미지는 `If-Match` 대상이 아니고 지원 건 버전을 올리지 않는다.
- `PUT /api/applications/{id}/image`(multipart `image`): `image/png`·`image/jpeg`·`image/webp`, 10MB 이하. 204. 형식이 다르면 400 `IMAGE_TYPE_UNSUPPORTED`, 크면 413, 저장소 실패는 503 `IMAGE_STORAGE_UNAVAILABLE`, 없거나 남의 지원 건이면 404 `APPLICATION_NOT_FOUND`.
- `GET /api/applications/{id}/image` → `PostingImageLink(URI url, Instant expiresAt)`, 5분짜리 서명 주소. 이미지가 없으면 404 `IMAGE_NOT_FOUND`.
- `DELETE /api/applications/{id}/image` → 204. 연결을 끊고 파일에 삭제 요청을 남긴다. 이미지가 없어도 204다.
- `ApplicationDetail`에 `boolean hasImage`를 더한다. 지원 건을 지우면 녹음처럼 이미지 파일에도 삭제 요청을 남긴다.

- [x] `ApplicationImageControllerTests`(녹음 테스트와 같은 Testcontainers MinIO): 올리면 상세 `hasImage`가 `true`이고 주소를 받는다. 다시 올리면 이전 파일에 `delete_requested_at`이 찍힌다. 지우면 `hasImage`가 `false`이고 주소 요청은 404다. 지원 건을 지우면 이미지 파일에 삭제 요청이 남는다. 남의 지원 건은 404, `image/gif`는 400. 저장소 호출에만 실패를 주입해 503 응답과 예약 파일 행의 삭제 요청을 확인한다.
- [x] `InitialSchemaTests`: `source_image_file_id`의 외래 키와 `ON DELETE SET NULL`을 확인하고, `source_image_key`가 없음을 확인한다.
- [x] 실패를 확인하고 구현한다. DBML을 맞춘다.
- [x] `./gradlew test` 통과 후 커밋한다.

## Task 3. 지원 건 쿼리와 저장 순서 도우미

**파일** — 새 `frontend/src/applications-query.js`, `frontend/test/applications-query.test.js`.

**인터페이스** — 이후 작업이 이 이름을 쓴다.
- 키: `applicationsKey = ['applications']`, `applicationKey(id) = ['application', id]`, `outcomesKey = ['application-outcomes']`. `routeId(text) → number|null`(양의 안전 정수 문자열만).
- `applicationsApi(send)` → `list()`, `detail(id, {signal})`, `outcomes()`, `register(body)`, `update(id, body, version)`, `progress(id, body, version)`, `sections(id, sections, version)`, `stages(id, stages, version)`, `remove(id, version)`, `addQuestion(id, input, setVersion)`, `updateQuestion(id, questionId, input, setVersion)`, `deleteQuestion(id, questionId, setVersion)`, `orderQuestions(id, ids, setVersion)`, `uploadImage(id, file)`, `imageLink(id)`, `deleteImage(id)`. 버전을 받는 함수는 `{body, version}`을 돌려준다.
- `stageLabel(app, outcomes) → string`: `interested` → `관심`, `writing`·`submitted` → `작성 중`, `in_progress` → 현재 전형 이름(없으면 `작성 중`), `closed` → 결과 선택지 이름(없으면 `결과 미지정`).
- `progressFor(label, app, outcomes) → {status, currentStageId, outcomeOptionId}`: `stageLabel`의 반대다. 결과 이름이면 `closed`에 지금 현재 전형을 유지해 보낸다(서버가 종료 당시 전형 이름을 남긴다).
- `applicationView(data, outcomes)`: 목록 항목이나 상세를 화면 모양 `{id, company, role, status, stages, stageIds, currentStageId, deadline, deadlineTime, deadlineDetails, serverDeadline, url, sourceText, sections, questions, questionCount, lastQuestionId, hasImage, version, questionSetVersion}`로 바꾼다. 마감의 화면 표현은 지금 `applyServerDetail`의 규칙을 옮긴다. `serverDeadline`에는 서버 마감 객체를 그대로 둔다. 날짜 없는 마감의 화면 표시는 이번에 바꾸지 않는다. 목록 항목에는 `questions`·`sections`·`sourceText`가 없으므로 빈 값으로 둔다.
- `basicsBody(view, {deadlineChanged}) → ApplicationUpdate 본문`: 회사·직무·주소·원문만 바꾸면 `serverDeadline`을 보낸다. 마감을 직접 수정하면 새 마감을, 날짜를 직접 지우면 `deadline: null`을 보낸다.
- `postingRequests(detailView, values) → 요청 목록`: 공고 수정 저장이 보낼 요청을 순서대로 정한다. 바뀐 것만 보낸다. 순서는 기본 정보 → 공고 항목 → 전형(편집 상태의 `{id, name}` 목록을 그대로 보낸다) → 문항 삭제 → 문항 추가 → 문항 수정 → 문항 순서 → 진행 상태다. 문항 순서 요청에는 기존 문항 id와 새 문항의 편집 행 표시를 함께 둔다. 실행할 때 문항 추가 응답의 id로 표시를 바꾸고 전체 id를 보낸다. 현재 전형 id가 편집한 목록에 없으면 마지막에 `관심`으로 바꾸는 진행 상태 요청을 넣는다.
- `createVersionChain(version) → {run(request), version(), reset(version)}`: `request(version)`을 하나씩 실행하고 응답의 `version`으로 다음 요청을 보낸다. 요청이 409로 실패하면 뒤에 기다리던 요청은 같은 오류로 끝나고, `reset` 전까지 새 요청도 보내지 않는다. 지원 건 버전과 문항 묶음 버전에 각각 하나씩 쓴다.

- [x] `applications-query.test.js`: `stageLabel`·`progressFor`가 관심·작성 중·전형·결과·결과 미지정을 서로 되돌린다. 결과로 바꾸면 현재 전형 id가 그대로 간다. `applicationView`가 마감 시각을 `HH:mm`으로 자르고 제목·메모·색이 모두 없으면 `deadlineDetails`를 두지 않는다. 상시 마감은 회사명만 바꾸면 마감 원본을 그대로 보내고, `fixed` 마감 날짜를 지우면 `deadline: null`을 보낸다. `postingRequests`가 이름을 바꾼 전형은 같은 id로 보내고, 삭제한 뒤 같은 이름으로 새로 넣은 전형은 `id: null`로 보낸다. 현재 전형을 지우면 마지막에 `관심` 요청을 넣고, 문항을 지우고 더하고 순서를 바꾸면 위 순서대로 낸다. 문항을 추가하면서 순서를 바꾸면 추가 응답의 id로 순서를 보낸다. 아무것도 바꾸지 않으면 빈 목록이다. `createVersionChain`은 두 요청이 겹쳐도 두 번째가 첫 응답의 버전으로 나가고, 409 뒤의 요청은 보내지 않는다. `routeId('12')`는 12, `routeId('application-x')`는 `null`.
- [x] 실패를 확인하고 구현한다.
- [x] `npm --prefix frontend test` 통과 후 커밋한다.

## Task 4. 목록·상세·일정·면접을 서버 조회에

**파일** — `frontend/src/main.jsx`, `frontend/src/pages/{Applications,Schedule,Interviews}.jsx`, `frontend/src/components/CareerLayout.jsx`, `frontend/src/{schedule-query,use-schedule,use-interview,interview-query}.js`, 새 `frontend/src/use-applications.js`. 테스트는 기존 `frontend/test/{schedule-query,interview-list}.test.js`와 Task 3 테스트.

**인터페이스**
- `useApplications()` → `{query, outcomes, applications}`: 목록과 결과 선택지 쿼리를 받아 `applicationView`로 바꾼 목록을 준다.
- `useApplication(id)` → `{query, application, save}`: 상세 쿼리와 지원 건 버전 줄(`createVersionChain`)을 묶는다. `save.basics(change)`·`save.progress(label)`·`save.sections(sections)`·`save.stages(stages)`·`save.remove()`는 요청을 보내고 응답으로 상세 캐시를 고친 뒤 `applicationsKey`를 무효화한다. 지우면 `['schedule-items']`·`['interviews']`도 무효화한다. 목록 화면처럼 상세를 받지 않은 곳에서 회사·직무·마감을 고칠 때는 `queryClient.fetchQuery(applicationKey(id))`로 상세를 먼저 받아 `basicsBody`를 만든다.

**화면**
- `main.jsx`: `store`·`useServerSync`·작업공간 저장 effect와 동기화 배너를 걷어낸다. 화면 주소의 지원 건·문항 id는 `routeId`로 읽는다. `application`·`posting`(수정)·`write`·`merge`·`interviews/<id>` 경로는 상세 쿼리로 지원 건을 받는다. 받는 중·실패는 `ServerState`로 보인다.
- 지원 현황: 목록 쿼리로 그린다. 회사·직무·단계 변경, 일정 창의 마감 저장은 위 `save`를 쓴다. 쓰기 경로는 `questionCount`가 있으면 `/write/<id>`(문항은 상세의 `lastQuestionId` 또는 첫 문항), 없으면 `/posting/<id>`다.
- 상세: 채용 절차 편집(`StageFields`)은 `{id, name}` 목록을 편집한다. 새 칸의 id는 `null`이고 순서를 옮겨도 입력 행의 id를 유지한다. `save.stages(stages)`는 이 목록을 `PUT /stages`에 그대로 보내고, 현재 전형을 지우면 이어서 진행 상태를 **관심**으로 바꾼다. 공고 항목 입력은 컴포넌트 상태에 두고 입력이 1초 멈추면 `save.sections`로 보낸다. 화면을 떠나거나 다른 칸으로 나가면 바로 보낸다. 단계·채용 절차·마감·삭제는 각 `save`를 부른다.
- 일정·면접: `scheduleStore`·`visibleSchedule`·`interviewList`·`useInterview`·녹음·제출본이 `application.server?.id` 대신 `application.id`를 쓴다. 일정 연결 선택지와 면접 추가는 목록 쿼리의 지원 건을 쓴다.
- 409는 상세 쿼리 위에 "다른 곳에서 바뀌었어요"와 **다시 불러오기**로 보인다. 다시 불러오면 버전 줄을 새 버전으로 `reset`한다.

- [x] `schedule-query.test.js`·`interview-list.test.js`의 서버 id 짝짓기 테스트를 `application.id` 기준으로 고쳐 실패를 확인한다.
- [x] 구현한다. 전환한 화면과 호출부에 `rg -n "application\.server|\.server\?\.id|serverDeletes"`를 실행한다. Task 5의 작성 화면·제출본 연결과 Task 6의 브라우저 작업공간은 각 작업에서 정리한다.
- [x] `npm --prefix frontend test`와 `npm --prefix frontend run build` 통과 후 커밋한다.

## Task 5. 공고 등록·수정, 작성 화면 연결, 화면 설정

**파일** — `frontend/src/pages/{Posting,Editor,Merge,Applications}.jsx`, `frontend/src/main.jsx`, `frontend/src/components/CareerLayout.jsx`, 새 `frontend/src/preferences.js`, 테스트 `frontend/test/{posting-questions,preferences}.test.js`.

**공고 등록·수정**
- 등록: `register` 한 번으로 회사·직무·마감·주소·원문·항목·전형·문항(`draftBody` 포함)을 보낸다. 결과로 받은 상세를 `applicationKey`에 넣고 `applicationsKey`를 무효화한다. 이미지로 등록했으면 이어서 `uploadImage`를 부른다. 이미지 올리기가 실패해도 다시 등록하지 않고 `/application/<id>?image=failed`로 간다. 상세는 이 쿼리가 있으면 "공고 이미지를 올리지 못했어요"를 보인다.
- 수정: 채용 절차 편집(`StageFields`)은 상세와 같은 `{id, name}` 목록을 쓴다. 이름으로 id를 다시 짝짓지 않는다. 마감 칸을 바꾸지 않고 저장하면 서버 마감 원본을 보낸다. `postingRequests(상세, 입력)`의 요청을 지원 건 버전 줄과 문항 묶음 버전 줄로 보낸다. 새 문항의 편집 행 표시를 추가 응답의 서버 id로 바꾼 뒤 전체 문항 순서를 보낸다. 중간에 실패하면 수정 창에 오류를 보이고 상세를 다시 받는다. 이미 보낸 요청은 되돌리지 않는다.
- 공고 이미지는 등록할 때만 올린다. 수정 화면은 기존 이미지를 유지한다.
- 상세의 공고 이미지는 `hasImage`일 때 펼치면 `imageLink`로 받은 주소를 쓴다. 주소가 만료돼 그림을 못 읽으면 한 번 다시 받는다.
- 등록 방식(`source`)은 저장하지 않는다. 수정 화면은 이 값을 쓰지 않는다.
- `Posting`의 `profile`은 작업공간의 `store.profile` 대신 로그인 응답의 `user`를 받는다.

**작성 화면** — `Editor`·`Merge`의 `serverQuestionId`는 문항 id 그대로다. `QuestionSubmissions`와 제출본 지정은 `application.id`와 문항 id를 바로 쓴다. `application.example` 분기를 없앤다.

**AI 채팅** — `templateMessages`를 `chatMessages`(`Map<문항 id, messages>`)로 바꿔 회사 문항에도 쓴다. 계정을 바꾸면 `AppWorkspace`가 다시 만들어져 비워진다.

**화면 설정** — `preferences.js`: `readPreferences(storage, accountId)`·`writePreferences(storage, accountId, value)`. 키는 `janovel.preferences.<accountId>`, 값은 `{leftWidth, rightWidth, recentApplications: number[]}`(최대 2개)다. 깨진 값은 기본값(240, 320, `[]`)으로 읽는다.
- 사이드바와 지원 현황의 **최근 작성**은 최근 id를 목록 쿼리에서 찾아 그린다. 지워진 지원 건은 건너뛴다. 카드는 회사와 직무를 보인다. 스냅샷 수는 문항 이력을 따로 받아야 하므로 뺀다. 최근 기록이 없을 때 예시 지원 건을 대신 보이던 동작은 없앤다.

- [x] `posting-questions.test.js`: 등록 본문이 문항의 `draftBody`를 담는다. `preferences.test.js`: 계정별 키에 저장하고 깨진 값은 기본값으로 읽는다. 최근 지원 건은 2개까지다. 실패를 확인한다.
- [x] 구현한다. `rg -n "application\.server|\.example\b|putAttachment|getAttachment|attachmentId|createApplication" frontend/src/pages frontend/src/components frontend/src/main.jsx`가 비어 있어야 한다.
- [x] `npm --prefix frontend test`와 `npm --prefix frontend run build` 통과 후 커밋한다.

## Task 6. 브라우저 작업공간 걷어내기

**파일** — 지운다: `frontend/src/{server-sync,use-server-sync,seed}.js`, `frontend/test/{server-sync,storage}.test.js`. 고친다: `frontend/src/storage.js`, `frontend/src/model.js`, `frontend/src/main.jsx`, 이 모듈들을 import하던 테스트. `comparison-sample.js`·`monolab-comparison-sample.js`는 `frontend/src`에서 쓰는 곳이 없으면 지우고, 테스트가 쓰던 예시는 테스트 안의 작은 준비 함수로 옮긴다.

- `storage.js`에는 `forgetLegacyStorage(storage, indexedDB)` 하나만 남긴다. 로그인 확인 때 한 번 불러 `janovel.frontend.v1`로 시작하는 키, `janovel.essay-template.access.`로 시작하는 키, IndexedDB `janovel-attachments`를 지운다. 실패해도 로그인은 이어간다.
- `model.js`에서 작업공간 검증(`validateStore`)과 작업공간 단위 함수(`updateQuestion` 등)를 지운다. 작성 이력 화면이 쓰는 문항 모양 함수는 남긴다.
- `main.jsx`의 오류 화면에서 "작성한 기록은 브라우저에 보관돼 있어요." 문장을 지운다.

- [x] `storage.test.js`를 `forgetLegacyStorage` 테스트로 바꿔 실패를 확인한다: 옛 작업공간·공통 자소서 접근 키는 지우고, 작성 중인 글 복구용 사본(`janovel.writing-draft.`)과 화면 설정(`janovel.preferences.`)은 남긴다.
- [x] 구현한다. `rg -n "server-sync|use-server-sync|seed\.js|loadStore|saveStore|validateStore|workspaceKey|storeFromOtherTab|janovel-attachments|serverDeletes" frontend/src`에는 `forgetLegacyStorage`의 IndexedDB 이름만 남아야 한다. `rg -n "application\.server|\.example\b|putAttachment|getAttachment|attachmentId|createApplication" frontend/src`도 실행해 남은 호출이 없는지 확인한다.
- [x] `npm --prefix frontend test`와 `npm --prefix frontend run build` 통과 후 커밋한다.

## Task 7. 브라우저 검증과 문서 반영

**시작 전에 사용자에게 개발 DB 초기화 동의를 받는다.** 동의하면 개발 PostgreSQL 데이터베이스를 비우고 V1과 개발 예시를 다시 적용한다.

- [x] 두 Chrome 컨텍스트로 같은 계정에서 확인한다.
  - 등록(링크·직접 입력·이미지)과 수정이 다른 컨텍스트에 보인다. 이미지는 상세에서 열린다. 이미지 업로드를 실패시키면 지원 건은 하나만 생기고 실패 안내가 보인다.
  - 지원 단계를 결과(최종 합격 등)로 바꾸면 다른 컨텍스트에도 같은 결과가 보인다.
  - 위 "리뷰에서 확인할 조건"을 차례로 확인한다. 네트워크 패널로 목록 화면의 요청 수를 센다.
  - 서버를 끊으면 오류와 **다시 시도**가 보인다.
  - 옛 `janovel.frontend.v1*` 키와 `janovel-attachments`가 지워지고, 화면 설정과 작성 중인 글 복구용 사본은 남는다.
  - 새로고침하면 AI 채팅 대화가 사라진다(의도한 동작).
- [x] Swagger UI에서 결과 선택지·이미지 API와 바뀐 목록·상세·진행 상태 스키마를 확인한다.
- [x] 문서를 고친다: [제품 기획](../../planning/01-product-plan.md)의 현재 구현과 공유용 [index.html](../../planning/index.html), [프론트 가이드](../../../frontend/README.md), [백엔드 가이드](../../../backend/README.md), [설계 원문](../../planning/15-server-source-frontend.md). "브라우저 작업공간", "동기화", "localStorage", "IndexedDB", "백업", "둘러보기"로 검색해 남은 설명을 고친다.
- [x] 검증 결과와 감수한 제약을 의사결정 로그에 남기고 커밋한다.
