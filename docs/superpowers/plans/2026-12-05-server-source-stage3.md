# 서버를 원본으로 바꾸기 3단계 구현 계획

> 서버 전환 3단계의 기록이다. 이후 문항 대화의 보관 방식은 [내 경험 개편과 AI 채팅](2026-12-08-janovel-ai-chat.md)에서 바뀌었다.

> 실행자는 `superpowers:executing-plans` 또는 `superpowers:subagent-driven-development`로 작업별 체크박스를 진행한다.

**목표** — 회사 문항과 내 공통 자소서 모두 작성 이력(버전, 작성 중인 글, 스냅샷, 연 버전)과 제출본을 서버에서 바로 읽고 쓴다. 다른 브라우저에서 같은 계정으로 열면 같은 이력이 보인다.

**구조** — 문항은 지원 건이 아니라 문항 묶음(`question_sets`)에 속한다. 주인 확인·잠금·문항 목록 버전이 묶음 한 행에 모인다. 프론트는 작성 이력 응답을 쿼리 캐시에 두고, 변환 함수 하나로 기존 화면이 쓰는 `model.js` 모양(분기·스냅샷)을 만든다. 작성 중인 글은 버전마다 저장 대기열로 보내고, 서버에 보내지 못한 글만 복구용으로 브라우저에 남긴다.

**기술** — Spring Boot·JPA·JdbcClient·PostgreSQL·MockMvc, React·TanStack Query 5·node:test. [설계 원문](../../planning/15-server-source-frontend.md#3-작성-이력제출본) · [문항 묶음](../../planning/16-question-sets.md) · [2단계 계획](2026-12-04-server-source-stage2.md)

## 공통 기준

- 구현 전 해당 작업의 테스트를 먼저 실행해 기대한 이유로 실패하는지 확인하고, 구현 후 같은 명령을 다시 실행한다. JUnit에는 한국어 `@DisplayName`, node:test에는 사용자가 관찰할 수 있는 결과를 적는다.
- **AI 채팅은 이 단계에서 다루지 않는다.** 회사 문항의 대화(`question.messages`)는 지금처럼 브라우저 작업공간의 문항에 남는다. 공통 자소서 문항의 대화는 브라우저 작업공간에 둘 곳이 없어 화면 메모리에만 두고, 새로 고치면 사라진다.
- **과도기 호환을 만들지 않는다.** 지원 건·문항·공고 화면과 `server-sync.js`는 4단계까지 그대로 둔다. 문항 API의 `If-Match`가 문항 묶음 버전으로 바뀌어 기존 동기화의 문항 수정·순서 변경이 409로 멈춰도 고치지 않는다. 예외는 Task 7의 등록 요청에 첫 글(`draftBody`)을 더하는 한 줄이다.
- **브라우저 저장소.** 작성 이력·제출본·공통 자소서는 서버와 화면 메모리(쿼리 캐시, 컴포넌트 상태)에만 둔다. 예외는 서버에 보내지 못한 작성 중인 글의 복구용 사본 하나다. 브라우저에만 있던 버전·스냅샷·제출본 묶음(`application.submissions`)·공통 자소서(`store.essayTemplates`)는 읽지도 옮기지도 않는다.
- 조회 실패에는 `ServerState`와 **다시 시도**, 작성 중인 글 충돌에는 기존 `DraftSyncNotice`의 선택(**서버 글 불러오기**·**내 글 저장**), 문항 목록 충돌에는 "다른 곳에서 바뀌었어요"와 **다시 불러오기**를 보인다.
- 화면 문구와 문서에는 **작성 중인 글**, **스냅샷**, **스냅샷 남기기**를 쓴다. 코드·API 이름(`draft`, `DRAFT_CONFLICT`)은 바꾸지 않는다.
- V1을 직접 고치고 [DBML](../../planning/posting-reference-proposal.dbml)도 맞춘다. 자동 테스트는 Testcontainers를 쓴다. **개발 DB 초기화는 사용자 동의를 받은 뒤에만 한다**(Task 8 시작 전에 묻는다). 지워질 데이터는 개발 DB의 모든 지원 건·작성 이력·일정·면접과 `user_essay_template_items`다.
- 코드 경로는 저장소 루트 기준이다. Java 파일은 `backend/src/main/java/com/janovel/domain/`, JUnit 파일은 `backend/src/test/java/com/janovel/domain/` 아래에 있다. Gradle 명령만 `backend/`에서 실행한다.
- 작업마다 의사결정 로그에 기록하고, 커밋 전에 staged diff와 검증 결과를 확인한다. 커밋 메시지에 공동 작성자 줄을 넣지 않는다.

## 리뷰에서 확인할 조건

| 조건 | 확인할 결과 | 작업 |
|---|---|---|
| 스냅샷 남기기 요청이 가는 동안 계속 입력한다 | 스냅샷은 누른 시점의 글이고, 그 뒤 입력은 새 저장 번호로 이어 저장된다. 409가 나지 않는다 | 4 |
| 다른 탭이 같은 버전의 글을 저장한 뒤, 이 탭은 입력 없이 창으로 돌아온다 | 다른 탭의 글이 보이고, 다음 입력이 충돌 없이 저장된다 | 4 |
| 입력하고 1초 안에 탭을 닫거나 저장이 실패한 채 화면을 떠난다 | 다시 열면 "저장 안 된 글이 있어요"와 **복구**·**버리기**가 보인다. 서버 글과 같으면 묻지 않는다 | 4·8 |
| 쓰는 도중 다른 탭에서 지원 건을 지운다 | 저장이 404로 끝나 무한 재시도 없이 오류를 보이고, 쓰던 글은 복구용 사본에 남는다. 서버에 남는 행이 없다 | 1·4 |
| 공통 자소서의 첫 문항을 두 탭이 동시에 추가한다(`If-Match: 0`) | 한 탭만 성공하고 다른 탭은 409와 **다시 불러오기**를 본다. 공통 묶음은 하나다 | 2·7 |
| 지원 상태를 바꾸는 요청과 문항 추가·작성 중인 글 저장이 겹친다 | 서로 409를 내거나 잠금을 기다리지 않는다 | 1 |

## Task 1. 문항 묶음 스키마와 주인 확인·잠금 이전

**파일** — `backend/src/main/resources/db/migration/V1__initial_schema.sql`, `docs/planning/posting-reference-proposal.dbml`, 새 `writing/entity/QuestionSet.java`·`writing/dao/QuestionSetRepository.java`·`writing/app/QuestionSets.java`. 기존 `writing/entity/EssayQuestion.java`, `writing/dao/{EssayQuestion,WritingVersion,Snapshot}Repository.java`, `writing/app/WritingHistory.java`, `application/entity/Application.java`, `application/app/{ApplicationService,ApplicationQuestionService}.java`, `application/dto/{ApplicationSummary,ApplicationDetail}.java`, `application/api/ApplicationQuestionController.java`, `application/exception/ApplicationErrorCode.java`. 테스트는 `InitialSchemaTests`, `application/api/{ApplicationQuestionControllerTests,ApplicationVersionControllerTests,ApplicationEditControllerTests}`, `writing/api/WritingHistoryControllerTests`, `writing/WritingHistoryStartTests`, `global/devseed` 통합 테스트.

**스키마** — [문항 묶음](../../planning/16-question-sets.md#스키마)의 SQL을 V1 표기(따옴표 식별자, 외래 키는 `ALTER TABLE … DEFERRABLE INITIALLY IMMEDIATE`)로 옮긴다.
- `question_sets(id, user_id, kind ('application'|'template'), application_id UNIQUE, version DEFAULT 0, last_question_id)`, `CHECK ((kind = 'application') = (application_id IS NOT NULL))`, `(application_id, user_id) → applications (id, user_id) ON DELETE CASCADE`, 부분 유니크 `(user_id) WHERE kind = 'template'`, 유니크 `(id, user_id)`.
- `applications`: `UNIQUE (id, user_id)`를 더하고 `last_question_id`와 그 외래 키를 없앤다.
- `essay_questions`: `application_id`를 `set_id NOT NULL → question_sets (id) ON DELETE CASCADE`로 바꾸고, 유니크 `(set_id, position)`·`(set_id, id)`를 둔다.
- `question_sets (id, last_question_id) → essay_questions (set_id, id) ON DELETE SET NULL (last_question_id)`.
- `user_essay_template_items`는 Task 2에서 지운다(이 작업에서는 그대로 둔다).

**만드는 것**
- `QuestionSet` 엔티티: `id`, `userId`, `kind`(`QuestionSet.Kind.APPLICATION|TEMPLATE`), `applicationId`(nullable), `version`, `lastQuestionId`. `increaseVersion()`.
- `QuestionSetRepository`: `findWithLockByApplicationIdAndUserId(long applicationId, long userId)`(`PESSIMISTIC_WRITE`), `findWithLockByIdAndUserId(long id, long userId)`(`PESSIMISTIC_WRITE`), `findByApplicationIdAndUserId`, `findAllByUserIdAndKind(long userId, Kind kind)`.
- `QuestionSets`(컴포넌트):
  - `QuestionSet beginApplication(long userId, long applicationId, Long expectedVersion)`: 묶음 행을 잠그고 버전을 비교한 뒤 올린다. 없으면 404 `APPLICATION_NOT_FOUND`, 다르면 409 `QUESTION_SET_CONFLICT`.
  - `void lockForWriting(long setId, long userId)`: 작성 이력 요청용 잠금. 버전은 올리지 않는다. 없으면 404 `QUESTION_NOT_FOUND`.
  - 문항 목록 조작 `add`·`update`·`delete`·`reorder`(지금 `ApplicationQuestionService`의 본문을 묶음 기준으로 옮김). 30개 제한, 순서 음수화 재배치는 그대로 쓴다.
- `ApplicationErrorCode.QUESTION_SET_CONFLICT(409, "다른 곳에서 먼저 바뀐 문항 목록이에요. 최신 내용을 불러와 주세요.")`. `QUESTION_LIMIT_EXCEEDED` 문구는 "자소서 문항은 30개까지 둘 수 있어요."로 바꾼다.
- 응답: `ApplicationSummary`·`ApplicationDetail`에 `questionSetVersion`을 더하고 `lastQuestionId`는 묶음에서 읽는다. 목록은 `findAllByUserIdAndKind`를 한 번 더 불러 지원 건 id로 맞춘다(지원 건마다 조회하지 않는다).

**바꾸는 것**
- 지원 건 등록은 같은 트랜잭션에서 묶음을 만든 뒤 문항을 넣는다. 지원 건 정보 수정·진행 상태·항목·전형·삭제는 지금처럼 `ApplicationChanges.begin`(지원 건 행)만 쓴다.
- 문항 API(`/api/applications/{applicationId}/questions`)는 경로·요청·응답 본문을 유지하고, `If-Match`와 `ETag`를 `questionSetVersion`으로 바꾼다. `ApplicationChanges`를 부르지 않는다. 생략 시 확인하지 않는 지금 규칙은 유지한다. Swagger의 `If-Match`·409 설명도 묶음 버전으로 고친다.
- 작성 이력: 주인 확인 쿼리를 `q.set.userId` 기준으로 바꾸고(`EssayQuestionRepository.findByIdAndSetUserId`, 버전·스냅샷의 `findSetIdBy…AndOwner`), `lockQuestion`·`lockVersion`·`lockSnapshot`은 묶음 행을 잠근다. 연 버전 저장(`openVersion`)은 묶음의 `last_question_id`를 바꾼다. `ApplicationRepository` 의존을 없앤다.
- `EssayQuestion`은 `application` 대신 `set`(`@ManyToOne(optional = false)`)을 가진다. `Application.lastQuestionId`를 없앤다.

- [x] 스키마 테스트(`InitialSchemaTests`): 지원 건 주인과 다른 `user_id`의 묶음, 사용자당 두 번째 공통 묶음, `kind = 'template'`인데 `application_id`가 있는 묶음을 DB가 거절한다. 지원 건을 지우면 묶음·문항·버전·스냅샷이 남지 않는다.
- [x] MockMvc: 문항 추가 응답 `ETag`가 `questionSetVersion`이고 지원 건 `version`은 그대로다. 문항을 추가한 뒤 받아 둔 지원 건 버전으로 지원 상태를 바꾸면 200이다. 반대로 지원 상태를 바꾼 뒤 받아 둔 `questionSetVersion`으로 문항을 고치면 200이다. 오래된 `questionSetVersion`은 409 `QUESTION_SET_CONFLICT`다. 목록·상세에 `questionSetVersion`이 있고, 작성 화면에서 연 문항이 `lastQuestionId`로 나온다. 다른 사용자의 지원 건 문항 API는 404다.
- [x] 동시성: 지원 건 삭제와 작성 중인 글 저장을 두 스레드로 겹친다. 저장은 200(삭제 전) 또는 404(삭제 후)로 끝나고, 끝난 뒤 그 지원 건의 묶음·문항·버전 행이 0개다.
- [x] `cd backend && ./gradlew test --tests '*InitialSchemaTests' --tests '*ApplicationQuestionControllerTests' --tests '*ApplicationVersionControllerTests' --tests '*WritingHistoryControllerTests'`로 실패를 확인한다.
- [x] V1·DBML·엔티티·저장소·서비스를 바꾼다. 개발 계정 예시(`DevSeed`)는 등록 서비스를 거치므로 묶음이 함께 생기는지만 확인한다.
- [x] `./gradlew test` 전체를 통과시켜 `feat: 문항을 지원 건 대신 문항 묶음에 두기`로 커밋한다.

## Task 2. 공통 자소서 API를 문항 묶음으로

**파일** — `writing/api/EssayTemplateController.java`, `writing/app/EssayTemplateService.java`, `writing/dto/EssayTemplate.java`(응답 모양으로 교체), `writing/app/WritingHistory.java`, `writing/exception/WritingErrorCode.java`, V1·DBML(`user_essay_template_items` 삭제). 테스트는 `writing/api/EssayTemplateControllerTests`, `writing/integration/EssayTemplateServiceTests`, `writing/dto/EssayTemplateTests`, `writing/api/WritingCombinationAndSubmissionTests`.

**만드는 것** — `@Profile("local")`을 없애 모든 프로필에서 켠다. 경로는 `/api/me/essay-template`.
- `GET` → `EssayTemplate(List<Question> questions, Long lastQuestionId, long version)`, `Question(long id, String prompt, Integer limit, String draftBody)`. 묶음이 없으면 `{questions: [], lastQuestionId: null, version: 0}`. `draftBody`는 연 버전(없으면 첫 버전)의 작성 중인 글이다. 문항 순서대로, 문항 수와 상관없이 쿼리 수가 일정하다.
- `POST /questions`, `PUT /questions/{questionId}`, `DELETE /questions/{questionId}`, `PUT /questions/order`: 요청·응답 본문은 지원 건 문항 API와 같고(`ApplicationRegistration.Question`, `ApplicationDetail.Question`, `QuestionOrder`) `ETag`는 묶음 버전이다. **`If-Match`는 필수**(없거나 숫자가 아니면 400 `INVALID_VERSION`). 묶음이 없을 때 `If-Match: 0`인 `POST`가 묶음을 만든다. 묶음이 없는데 0이 아니거나, 묶음이 있는데 0이면 409 `QUESTION_SET_CONFLICT`. 서비스는 Task 1의 `QuestionSets` 조작을 쓴다. 사용자 행 잠금(`users FOR UPDATE`)은 없앤다.
- `WritingErrorCode.SUBMISSION_NOT_ALLOWED(400, "공통 자소서에는 제출본을 지정할 수 없어요.")`. 공통 문항의 `PUT·DELETE /api/questions/{id}/submission`은 이 오류다. 공통 문항의 작성 이력 응답 `submission`은 항상 `null`이다.
- `user_essay_template_items`, 옛 `PUT /api/me/essay-template`(전체 교체)와 그 DTO 검증을 없앤다.

- [x] MockMvc: 빈 계정의 `GET`이 빈 목록·버전 0이다. `If-Match: 0` 첫 추가 → 200과 `ETag: "1"`, 같은 요청을 다시 `0`으로 보내면 409이고 묶음은 하나다. 수정·삭제·순서 바꾸기와 31번째 추가(409 `QUESTION_LIMIT_EXCEEDED`), `If-Match` 생략(400). 공통 문항에서 버전 만들기·스냅샷 남기기·조합·연 버전이 동작하고 `GET`의 `draftBody`·`lastQuestionId`에 반영된다. 다른 사용자의 공통 문항·버전·스냅샷은 작성 이력 API에서 404다. 공통 문항 제출본 지정·해제는 400 `SUBMISSION_NOT_ALLOWED`다. `local`이 아닌 프로필에서도 200이다.
- [x] 위 테스트로 실패를 확인하고 구현한 뒤 `./gradlew test`를 통과시킨다. Swagger 설명(`@Operation`, 성공·오류 `@ApiResponse`)을 새 동작에 맞춘다.
- [x] `feat: 공통 자소서 문항을 문항 묶음 API로`로 커밋한다.

## Task 3. 지원 건 제출본 목록과 등록 때의 첫 글

**파일** — `writing/api/WritingHistoryController.java`(또는 새 컨트롤러), `writing/app/WritingHistory.java`, 새 `writing/dto/ApplicationSubmission.java`, `application/dto/ApplicationRegistration.java`, `application/app/ApplicationService.java`. 테스트는 `writing/api/WritingCombinationAndSubmissionTests`, `application/api/ApplicationControllerTests`.

**만드는 것**
- `GET /api/applications/{applicationId}/submissions` → `List<ApplicationSubmission>`, `ApplicationSubmission(long questionId, int position, String prompt, String body, String label, Long sourceVersionId, Long sourceSnapshotId, Instant updatedAt)`. 제출본이 있는 문항만 문항 순서대로 준다. 없거나 남의 지원 건이면 404 `APPLICATION_NOT_FOUND`. 쿼리 하나로 읽는다. 면접 준비 자료가 쓴다.
- `ApplicationRegistration.Question`에 선택 필드 `draftBody`(최대 20,000자, NUL 금지, 생략·`null`은 빈 글)를 더한다. 등록 때 각 문항의 기본 버전이 이 글로 시작한다(저장 번호 0, 기준 스냅샷 없음, `dirty`는 글이 비어 있지 않을 때 `true`). 공고 등록의 **내 공통 자소서 불러오기**가 쓴다.

- [x] MockMvc: 문항 3개 중 2·3번에만 제출본을 지정하면 목록이 2번·3번 순서로 나온다. 다른 사용자는 404다. `draftBody`를 준 문항의 작성 이력에서 작성 중인 글이 그 글이고 `dirty`가 `true`다. 20,001자는 400이다.
- [x] 실패를 확인하고 구현한 뒤 `./gradlew test`를 통과시켜 `feat: 지원 건 제출본 목록과 등록 첫 글 받기`로 커밋한다.

## Task 4. 작성 이력 쿼리와 작성 중인 글 저장 도우미

**파일** — 새 `frontend/src/writing-query.js`, `frontend/test/writing-query.test.js`. 기존 `frontend/src/save-queue.js`, `frontend/test/save-queue.test.js`.

**만드는 것** (`writing-query.js`)
- 키: `writingKey(questionId) = ['writing', questionId]`, `submissionsKey(applicationId) = ['submissions', applicationId]`. 화면 키: `versionKey(id) = 'server-version-' + id`, `snapshotKey(id) = 'server-snapshot-' + id`, `versionIdOf(branchId) → number|null`, `snapshotIdOf(key) → number|null`.
- `writingApi(send)` → `history(questionId, {signal})`, `saveDraft(versionId, {body, revision}, {keepalive})`, `snapshot(versionId, {body, revision, title, description})`, `createVersion(questionId, {name, description})`, `renameVersion(versionId, {name, description})`, `deleteVersion(versionId)`(이력 반환), `deleteSnapshot(snapshotId)`(이력 반환), `combine(questionId, {body, name, description})`, `openVersion(questionId, versionId)`, `submit(questionId, change)`, `clearSubmission(questionId)`, `submissions(applicationId)`. 두 삭제 함수는 성공하면 응답 이력을 반환하고, 404를 포함한 실패는 오류를 던진다.
- `writingQuestion(history, {question, drafts = new Map()}) → question`: 서버 이력을 기존 `model.js` 문항 모양으로 바꾼다. 읽기 전용이다. `question`에서 `id`·`prompt`·`limit`·`messages`를 가져오고, 아래는 서버 값으로 만든다.
  - 분기: 버전마다 `{id: versionKey, name, description, color: colors[(position - 1) % colors.length], order: position, createdAt, snapshotIds, fromIds: fromSnapshotId가 있으면 [snapshotKey], draft}`.
  - 작성 중인 글: `text`는 `drafts.get(versionId) ?? draft.body`, `baseIds`는 기준 스냅샷, `dirty`는 지금 `writing-sync.js`의 `followServerBase`와 같은 규칙(글이 기준 스냅샷 글과 다르거나 마지막 스냅샷이 기준이 아님), `closed = !dirty`, `updatedAt`.
  - 스냅샷: 번호순, `{id: snapshotKey, branchId, text: body, title: title || '스냅샷 ' + number, description, label: 'v' + number, order, createdAt, parentIds}`(이력에 없는 부모는 뺀다).
  - `activeBranchId`는 `activeVersionId`의 분기(없으면 첫 버전). `submissionHistory`는 제출본이 있으면 지금 `receiveSubmission`과 같은 항목 하나(`id: 'server-submission-' + question.id`), 없으면 `[]`.
- `writingChanges(before, after) → {drafts: [{versionId, text}], activeVersionId: number|null, messages: array|null}`: 화면이 `onSave`로 넘긴 다음 문항에서 서버에 보낼 변화를 뽑는다. 분기·스냅샷 목록이 달라졌으면 `Error('UNSUPPORTED_WRITING_CHANGE')`를 던진다(버전·스냅샷은 API로만 만든다).
- `createSaveQueue`에 `version()`(다음 저장에 쓸 버전)을 더한다.
- `createDraftWriter(api, versionId, draft, {onSaved, onConflict, backup}) →`
  - `change(text)`: 1초 뒤 저장하도록 대기열에 넣고 복구용 사본을 쓴다. `text()`·`state()`(`'saved'|'pending'|'saving'|'save-error'|'conflict'`)·`conflict()`(서버 글).
  - `flush({keepalive})`: 대기 글을 바로 보낸다. 저장 응답의 글이 지금 글과 같으면 복구용 사본을 지운다.
  - `snapshot({title, description}) → {snapshot, draft}|null`: 대기 글을 먼저 보내고, 지금 글과 `version()`으로 스냅샷을 요청한다. 성공하면 응답 `draft.revision`으로 대기열을 `reset`하고, 그사이 입력한 글이 있으면 이어 보낸다. `DRAFT_CONFLICT`면 충돌 상태로 두고 `null`.
  - `receive(draft)`: 쿼리가 새 이력을 받았을 때 부른다. 보낼 글이 없고 충돌도 아니면 그 `revision`으로 `reset`한다.
  - `resolve('local'|'server')`: `'local'`은 서버 글의 `revision`으로 `reset`하고 내 글을 보낸다. `'server'`는 내 글과 복구용 사본을 버리고 서버 글을 받는다.
  - 409 `DRAFT_CONFLICT`는 `error.body.currentDraft`로 충돌 상태가 된다. 그 밖의 실패(404 포함)는 `'save-error'`이고 자동 재시도하지 않는다.
- `draftBackup(storage, userId) → {read(versionId), write(versionId, {body, revision}), remove(versionId)}`. 키는 `janovel.writing-draft.<userId>.<versionId>`. 이 단계에서 쓰는 유일한 브라우저 저장소다.
- `createWritingSessions() → {writer(versionId, create), each(fn), drop(versionId), dispose()}`: 화면을 다시 그려도 버전별 저장 도우미를 이어 쓰게 한다. 계정마다 하나다.

- [x] writing-query 테스트(가짜 `api`·`storage`·타이머):
  - 서버 이력(버전 2개, 스냅샷 3개, 부모 연결, 제출본)을 바꾸면 분기 순서·색·스냅샷 번호·`baseIds`·`dirty`·`activeBranchId`·`submissionHistory`가 위 규칙대로다. `drafts`의 글이 서버 글보다 앞선다.
  - `writingChanges`가 글 변경·연 버전 변경·대화 변경을 뽑고, 분기를 더한 변경은 던진다.
  - 저장 번호 4에서 A 저장 중 B·C 입력 → A·C만 가고 `revision`은 4·5다.
  - 스냅샷 요청 중 D를 입력하면 스냅샷 본문은 요청 시점 글이고, D는 스냅샷 응답의 `revision`으로 저장된다(409 없음).
  - 다른 곳에서 바뀐 `revision` 7 이력을 `receive`하면, 보낼 글이 없을 때 다음 입력이 7로 간다. 보낼 글이 있으면 그대로 두고, 저장이 409면 충돌 상태가 된다. `resolve('local')`은 서버 `revision`으로 내 글을 보내고, `resolve('server')`는 사본을 지운다.
  - 저장 실패(500, 404) 뒤 사본이 남고 자동 재시도가 없다. 성공 뒤 사본이 지워진다.
- [x] `node --test frontend/test/writing-query.test.js frontend/test/save-queue.test.js`로 실패를 확인하고 구현해 통과시킨다.
- [x] `feat: 작성 이력 쿼리와 작성 중인 글 저장 도우미`로 커밋한다.

## Task 5. 작성·병합·제출본을 서버 조회에 연결

**파일** — 새 `frontend/src/use-writing.js`. 기존 `frontend/src/pages/{Editor,Merge,Applications,Interviews}.jsx`, `frontend/src/{main.jsx,model.js,writing-query.js,interview.js}`, `frontend/test/{writing-query,interview}.test.js`. 삭제: `frontend/src/{writing-sync,use-writing-sync,submission-sync}.js`, `frontend/test/{writing-sync,writing-cleanup}.test.js`.

**만드는 것** — `useWriting({questionId, question, userId, sessions, onMessages, onOpenVersion})`. 반환값은 지금 `useWritingSync`의 이름을 지켜 Editor 변경을 줄인다.
- `query`, `question`(Task 4 `writingQuestion`으로 만든 문항, 이력이 없으면 `null`), `phase`(`'loading'|'load-error'|'ready'`), `reload()`.
- `save(update)`: `update`(다음 문항 또는 함수)를 `writingChanges`로 나눠 작성 중인 글은 도우미의 `change`, 연 버전은 쿼리 캐시의 `activeVersionId`를 바꾼 뒤 `onOpenVersion`, 대화는 `onMessages`로 보낸다.
- `forBranch(branchId)` → `DraftSyncNotice`가 받는 `{phase, retry?, serverBody?, choose?}`.
- `createVersion(name, description) → branchId`, `saveSnapshot(branchId, text, title, description) → snapshotKey|null`(글이 도우미의 글과 다르면 먼저 `change(text)`), `renameVersion(branchId, name, description)`, `deleteVersion(branchId)`, `deleteSnapshot(snapshotKey)`, `combine({body, name, description}) → {branchId, snapshotKey}`. 성공 응답으로 쿼리 캐시를 고친다(버전·스냅샷 응답은 해당 항목을, 삭제 응답은 이력 전체를 넣는다). 지운 버전의 도우미와 복구용 사본을 지운다.
- 삭제가 404면 `useWriting`이 `writingKey(questionId)` 쿼리를 다시 받아 화면을 맞춘다. 삭제 404 안내는 띄우지 않는다.
- `recovery`(`{versionId, body}|null`), `recover()`, `discardRecovery()`: 이력을 받았을 때 복구용 사본이 서버 글과 다르면 묻고, 같으면 조용히 지운다.
- 쿼리는 `writingKey(questionId)`, 화면을 열 때 다시 받고(`refetchOnMount: 'always'`) 창 포커스 때도 받는다. 받은 이력은 각 버전 도우미의 `receive`로 넘긴다. `pagehide`와 화면을 떠날 때 보낼 글은 `flush({keepalive: true})`로 보낸다.

**바꾸는 것**
- `main.jsx`: `App`에서 `createWritingSessions()`를 한 번 만들고 계정이 바뀌면 `dispose`한다. Editor·Merge에 `userId`(로그인 응답의 `user.id`)와 `sessions`를 넘긴다. 대화는 지금처럼 `saveQuestion`으로 작업공간 문항에 저장한다.
- `Editor`: `serverQuestionId == null`이면 `Empty`("서버에 연결되지 않은 문항이에요", 지원 현황 링크). 이력 조회 중에는 지금 문구, 실패면 `ServerState`와 **다시 시도**. 준비되면 `question = writing.question`, `onSave = writing.save`, `draftSync = writing`으로 `EditorWorkspace`를 그린다.
- `EditorWorkspace`: `draftSync.phase === 'local'`인 갈래(브라우저에서 버전·스냅샷 만들기·지우기, `createWritingOption`·`snapshot`·`applyCleanup`으로 바로 저장)를 없애고 서버 갈래만 둔다. `writingVersionId`는 `versionIdOf`로 바꾼다. 복구용 사본이 있으면 `DraftSyncNotice` 자리에 "저장 안 된 글이 있어요"와 **복구**·**버리기**를 보인다. 공통 자소서에서는 지금처럼 제출본 지정을 보이지 않는다.
- `Merge`: 같은 훅의 `question`으로 그리고, **합쳐서 새 버전 만들기**는 `combine` 뒤 만든 스냅샷으로 이동한다. 브라우저 조합(`combineWritingOptions`)을 부르지 않는다.
- 제출본 창(`QuestionSubmissions`): 문항마다 `writingKey`로 이력을 받아(`useQueries`, 작성 화면과 같은 캐시) `writingQuestion`으로 그린다. 문항마다 버전을 골라야 해서 문항 수만큼 요청한다(최대 30). 지정·수정·교체는 `writingApi.submit` → 해당 이력 캐시의 `submission`을 바꾸고 `submissionsKey`를 무효화한다. `submissionChange(record)`(스냅샷이면 `{snapshotId}`, 작성 중인 글이면 `{versionId, versionBody}`, 직접 고친 글이면 `{body}`)는 `writing-query.js`에 둔다.
- 작성 화면의 제출본 지정(별 버튼)도 같은 `submit`을 쓴다.
- 면접 준비: `materialAnswers(rows)`가 `GET /api/applications/{id}/submissions` 응답을 `{questionId, number: position, title: prompt, label, text: body}`로 바꾼다. 자료 칸·자료 기반 연습이 이 쿼리(`submissionsKey(application.server.id)`)를 읽는다. 조회 중·실패 표시는 지금 문구를 쓴다.
- `saveQuestion`으로 제출본을 작업공간에 옮기던 경로(`onSaveQuestion`, 2단계 리뷰 5번)를 없앤다.

- [x] use-writing의 순수 부분(복구 판단 `recoveryFor(backup, history)`, 캐시 갱신 `withVersion`·`withSnapshot`·`withRenamedVersion`)을 `writing-query.test.js`에 테스트로 더해 실패를 확인한다.
- [x] `materialAnswers`가 순서·제목·본문을 맞추고 빈 목록이면 빈 배열인지 확인한다. `submissionChange`가 세 경우를 맞추는 테스트를 더하고 먼저 실패를 확인한다.
- [x] 작업공간 검증에서 옛 `writingServer` 필드를 읽는 코드를 제거한다. 위 변경을 구현한다. `rg -n "writing-sync|use-writing-sync|submission-sync|writingServer|phase==='local'" frontend/src`가 비어 있어야 한다.
- [x] `npm --prefix frontend test`, `npm --prefix frontend run build`를 통과시켜 `feat: 작성 화면이 작성 이력을 서버에서 바로 읽고 쓰기`로 커밋한다.

## Task 6. 옛 제출본 묶음 화면과 주소 정리

**파일** — `frontend/src/pages/{Applications,Interviews}.jsx`, `frontend/src/{main.jsx,model.js}`, `frontend/test/model.test.js`. 삭제: `frontend/src/pages/Submissions.jsx`.

**바꾸는 것**
- 이름 붙은 제출본 묶음 화면(`Submissions.jsx`, `freezeSubmission`)과 `#/submissions/<id>` 경로를 없앤다. 작업공간 검증에서도 옛 제출본 묶음을 읽지 않는다.
- 지원 건 상세는 `?submissions=open`이면 서버 제출본 창을 연다. 면접 준비의 **제출본 설정하러 가기**는 `#/application/<id>?submissions=open`으로 간다.

- [x] 지원 건 상세의 `submissions=open` 쿼리에서 제출본 창을 열고, 쿼리를 생략하면 닫혀 있는지 테스트한다.
- [x] 실패를 확인하고 구현한다. `rg -n "submission-sync|freezeSubmission|application\.submissions|/submissions/|pages/Submissions" frontend/src`가 비어 있어야 한다.
- [x] 프론트 테스트와 빌드를 통과시켜 `feat: 제출본을 서버에서 바로 읽고 지정하기`로 커밋한다.

## Task 7. 공통 자소서 화면과 불러오기

**파일** — `frontend/src/essay-template.js`, `frontend/src/components/EssayTemplateQuestions.jsx`, `frontend/src/pages/Posting.jsx`, `frontend/src/main.jsx`, `frontend/src/server-sync.js`, `frontend/test/{essay-template,server-sync}.test.js`.

**만드는 것** (`essay-template.js`, 옛 함수는 지운다)
- `templateKey = ['essay-template']`, `essayTemplateApi(send)` → `get()`, `add(input, version)`, `update(questionId, input, version)`, `remove(questionId, version)`, `order(ids, version)`. 각 쓰기는 `{body, version}`(응답 `ETag`)을 돌려준다.
- `templateApplication(view)` → `{id: ESSAY_TEMPLATE_ID, company: '내 공통 자소서', role: '', questions: [{id: String(serverId), serverId, prompt, limit, messages}], lastQuestionId}`. 대화(`messages`)는 `App`의 메모리 맵에서 문항별로 붙인다.
- `templateQuestionChanges(questions, fields) → [{kind: 'add'|'update', …}]`와 `saveTemplateQuestions(api, changes, version) → version`: 바뀐 문항만 차례로 보내고 응답 버전을 다음 요청에 쓴다. 409면 멈추고 던진다.
- `importItems(view) → [{prompt, limit, draftBody}]`: 공고 등록의 **내 공통 자소서 불러오기**용.

**바꾸는 것**
- `main.jsx`: `store.essayTemplates`와 옛 `requestEssayTemplate` 동기화 효과를 없앤다. 공통 자소서 경로는 `useQuery(templateKey)`로 그리고, 문항이 없으면 지금 첫 화면(**문항 추가**)을, 주소에 문항이 없으면 `lastQuestionId` 문항을 연다. `serverQuestionId`는 `question.serverId`다.
- `EssayTemplateQuestions`: 저장하면 `saveTemplateQuestions`로 서버에 보내고 `templateKey`를 다시 받는다. 409면 "다른 곳에서 바뀌었어요"와 **다시 불러오기**. 첫 문항은 `If-Match: 0`으로 보낸다. 글자 수 제한은 `limit` 하나로 쓴다(`templateLimit`을 없앤다).
- `Posting`: `templateQuestions` 대신 `essayTemplateApi.get()`과 `importItems`를 쓴다.
- `server-sync.js`: 새 지원 건 등록 요청(`POST /api/applications`)의 문항에 그 문항 첫 분기의 작성 중인 글을 `draftBody`로 더한다(비면 뺀다). 다른 동기화 동작은 바꾸지 않는다.

- [x] 테스트: `templateQuestionChanges`가 새 문항·고친 문항만 뽑는다. `saveTemplateQuestions`가 버전 0 → 1 → 2로 이어 보내고 409에서 멈춘다. `importItems`가 순서와 `draftBody`를 지킨다. 등록 요청 본문에 `draftBody`가 들어가고 빈 글이면 빠진다(`server-sync.test.js`).
- [x] 실패를 확인하고 구현한다. `rg -n "essayTemplates|requestEssayTemplate|templateLimit|getEssayTemplateQuestions" frontend/src`가 비어 있어야 한다.
- [x] 프론트 테스트와 빌드를 통과시켜 `feat: 공통 자소서를 서버 문항 묶음으로 쓰기`로 커밋한다.

## Task 8. 브라우저 검증과 문서 반영

- [x] **개발 DB 초기화에 대해 사용자 동의를 받는다.** 동의하지 않으면 2단계처럼 공유 개발 DB와 분리한 테스트 DB에서 검증한다. 기존 compose 실행 상태를 기록하고 이번에 시작한 서비스만 끈다.
- [x] 격리된 브라우저 컨텍스트 A·B에서 같은 계정으로 로그인한다.
  - A에서 글을 쓰고 스냅샷을 남기면 B를 새로 열었을 때 같은 이력이 보인다. 둘이 같은 버전을 고쳐 충돌 선택이 뜨고, 고른 글이 양쪽에 남는다.
  - 스냅샷 요청을 늦춘 채 본문을 계속 입력한다. 새로고침 뒤 스냅샷은 누른 시점의 글이고, 작성 중인 글에는 이후 입력까지 남는지 확인한다.
  - 늦춘 스냅샷 요청을 실패시켜 창 밖 오류를 확인한다. 스냅샷 창을 다시 열어 이름과 설명이 남았는지 확인한다.
  - 스냅샷 응답을 기다리며 다른 기록을 열었을 때 보고 있는 기록이 바뀌지 않는지 확인한다.
  - 저장 요청을 막고 입력한 뒤 탭을 닫았다가 다시 열어 **복구**·**버리기**를 확인한다.
  - 새 버전·이름 바꾸기·삭제·합치기, 제출본 지정·교체를 A에서 하고 B에서 확인한다.
  - 탭 A·B에서 같은 버전 또는 스냅샷을 지우면 늦게 지운 쪽도 삭제 오류 안내 없이 화면에서 사라진다.
  - 면접 준비 자료 칸이 제출본 목록 한 번으로 그려지는지 네트워크 탭에서 본다.
- [x] 공통 자소서: 문항 추가(첫 문항은 `If-Match: 0`), 버전·스냅샷, 다른 탭의 동시 첫 추가(한쪽 409), 제출본 지정이 보이지 않는지, 공고 등록의 **내 공통 자소서 불러오기**로 만든 지원 건의 작성 중인 글이 서버에 남는지 확인한다.
- [x] Swagger UI에서 문항 묶음 버전 설명, 공통 자소서 API, 제출본 목록, `SUBMISSION_NOT_ALLOWED`를 확인한다.
- [x] 문서: 제품 기획 현재 구현(공유 HTML 포함), 프론트·백엔드 README, [작성 이력 API](../../planning/12-writing-history-api.md), [서버를 원본으로 바꾸기](../../planning/15-server-source-frontend.md)의 3단계 상태, [문항 묶음](../../planning/16-question-sets.md)을 실제 동작에 맞춘다. "공통 자소서 API는 `local` 프로필에서만"이라는 설명을 고친다. `rg -n 'writing-sync|submission-sync|essayTemplates|user_essay_template_items|local. 프로필|last_question_id|제출본 관리|제출본 묶음' docs frontend/README.md backend/README.md AGENTS.md`로 현재 설명과 과거 기록을 구별한다.
- [x] `cd backend && ./gradlew test`, `npm --prefix frontend test`, `npm --prefix frontend run build`를 실행해 명령·개수·브라우저 결과를 의사결정 로그에 남기고 `docs: 작성 이력 서버 전환 검증 결과 기록`으로 커밋한다.
