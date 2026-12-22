# 공고 인사이트(직무 분석) 구현 계획

> 2026-12-19 최초 구현 계획의 기록이다. 이후의 모델과 추론 강도, 분석 입력, 결과 교체와 MCP 권한 범위는 [공고 인사이트 설계](../specs/2026-12-19-posting-insights-design.md)를 따른다.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 자소서 작성 화면에서 웹 검색 기반 JaNovel 인사이트(직무 분석)를 백그라운드로 만들어 구독자에게 공유한다. 사용자 AI가 MCP로 저장한 마크다운 인사이트를 본인에게 보여 준다. 구독자의 JaNovel AI 초안에는 JaNovel 인사이트를 넣는다.

**Architecture:** 새 도메인 `com.janovel.domain.insight`를 둔다. 공유 키 계산(`InsightTargets`), 결과 정리(`InsightSanitizer`), OpenAI 웹 검색 호출(`OpenAiInsightModel`), DB 작업 상태(`InsightJobs`)와 작업기(`InsightWorker`), API·MCP 도구로 나눈다. 초안은 `ChatMaterials`가 `InsightChoice`로 인사이트를 넣는다. 기기 연결은 나중에 이 선택 값만 연다.

**Tech Stack:** Spring Boot, JdbcClient, PostgreSQL·Flyway, OpenAI Responses API(`web_search`), Spring AI MCP(`@McpTool`), React 19 + TanStack Query, `react-markdown`, JUnit 5·MockMvc·Testcontainers, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-19-posting-insights-design.md`

## Global Constraints

- 새 마이그레이션은 `V5__posting_insights.sql`이다. 테이블을 더하고 CHECK 허용 값만 넓힌다. 기존 열은 바꾸거나 지우지 않는다(Blue/Green 동시 실행). DBML(`docs/planning/posting-reference-proposal.dbml`)도 맞춘다.
- 모델: `gpt-6.2-sol`, 추론 강도 `medium`, 설정 `OPENAI_INSIGHT_MODEL`로 변경, 호출 제한 시간 180초, `store: false`, `tools: [{"type":"web_search"}]`, `include: ["web_search_call.action.sources"]`.
- 작업: 2초마다 대기 행을 잡는다. 임차 4분, 최대 2회 시도, 서버당 동시 실행 기본 4(`janovel.insight.concurrency.slots`). 채팅의 `AiSlots`와 따로 둔다.
- 다시 분석 조건: 결과 없음, 실패, 입력 해시 변경, 생성 후 7일 경과.
- 제한: `POST /api/applications/{id}/insight` 사용자별 1분 5회. 새 분석 시작은 사용자별 한국 시간 하루 20건이고, 넘으면 429 "오늘 분석할 수 있는 횟수를 다 썼어요". `AiQuota`는 차감하지 않는다.
- 결과 정리: 문장 필드 1,000자, 배열 8개, `sources` 15개. 넘으면 그 항목을 버린다(자르지 않음).
- 구독자: 유효한 `user_ai_plans` 지정이 `free`가 아닌 계정. `ai_events`는 구독이 아니다.
- 내 AI 인사이트: 공백을 뺀 길이 1자 이상, 원문 30,000자 이하, NUL 문자 거절. 그 밖의 검사는 하지 않는다. MCP 권한은 `insights.write`다.
- 백엔드 테스트에는 한국어 `@DisplayName`을 쓰고, 프론트 `node:test` 이름에는 의도를 드러낸다. 커밋 메시지는 `<type>: <한국어 요약>`이며 공동 작성자 줄을 넣지 않는다.
- 화면·문서 용어는 AGENTS.md를 따른다. 지금 고칠 수 있는 글은 "작성 중인 글"이라고 쓴다.
- 프론트 화면 코드를 쓰기 전에 화면안을 사용자에게 보여 주고 확인을 받는다(Task 10 Step 1).

## Review Focus

1. **잘못된 원문 주소.** 링크가 공고 상세 주소가 아니면 `PostingKeys.key`가 `INVALID_POSTING_URL`을 던진다. 인사이트 조회가 500이 되지 않고 링크가 없는 공고처럼 다뤄야 한다. 테스트는 Task 2 `invalidSourceUrlFallsBackToPrivate`.
2. **분석 중 지원 건 삭제.** 전용 행은 지원 건과 함께 지워진다. 작업기가 끝날 때 0행 갱신이어도 예외나 재시도 없이 끝나야 한다. 테스트는 Task 5 `completeAfterApplicationDeletedIsNoop`.
3. **분석 중 공고 재추출.** 결과에는 요청 때의 `job_input_hash`가 저장되고, 조회하면 "공고 내용이 바뀌었어요"(`inputChanged=true`)가 보여야 한다. 테스트는 Task 7 `postingChangedWhileRunningShowsInputChanged`.
4. **모든 출처가 검색 결과에 없는 응답.** 출처와 `sourceIds`는 비워지지만 문장은 남아 저장된다. 테스트는 Task 3 `dropsAllUnverifiedSourcesButKeepsText`.
5. **공백뿐인 마크다운.** MCP 저장을 거절하고 기존 인사이트를 지우지 않는다. 테스트는 Task 8 `rejectsBlankMarkdownAndKeepsPrevious`.

---

### Task 1: V5 마이그레이션과 DBML

**Files:**
- Create: `backend/src/main/resources/db/migration/V5__posting_insights.sql`
- Modify: `docs/planning/posting-reference-proposal.dbml`
- Test: `backend/src/test/java/com/janovel/InsightMigrationTests.java`

**Interfaces:**
- Produces: 테이블 `posting_insights`, `user_posting_insights`, `insight_starts`. `ai_usage.feature`에 `'insight'` 허용.

- [ ] **Step 1: 실패하는 테스트 작성.** `AiMigrationTests`처럼 별도 컨테이너에서 target 4까지 올린 뒤 V5만 적용한다.
  - `@DisplayName("운영 V4에 V5만 적용하면 공유·전용 인사이트와 내 AI 인사이트를 저장할 수 있다")`
  - `migrationsExecuted == 1`이다.
  - 공유 행 `(posting_key, role_key)`과 전용 행 `(application_id)`을 각각 넣을 수 있다.
  - 둘 다 채운 행과 둘 다 빈 행은 CHECK 위반이다. 같은 `(posting_key, role_key)` 두 번째 행은 UNIQUE 위반이다.
  - `user_posting_insights`에 공백뿐인 마크다운(`'   '`)과 30,001자를 넣으면 CHECK 위반이다.
  - 지원 건을 지우면 전용 행과 내 AI 인사이트가 지워지고 공유 행은 남는다.
  - `ai_usage`에 `feature='insight'`를 넣을 수 있다.
- [ ] **Step 2: 실패 확인.** `cd backend && ./gradlew test --tests com.janovel.InsightMigrationTests` → V5 없음으로 FAIL.
- [ ] **Step 3: `V5__posting_insights.sql` 작성.** 설계 9절의 두 테이블을 그대로 만든다. 더해야 할 것은 다음과 같다.
  - `job_state CHECK IN ('idle','queued','running','failed')`, 기본값 `'idle'`
  - `user_posting_insights.markdown CHECK (btrim(markdown) <> '' AND char_length(markdown) <= 30000)`
  - `insight_starts(id bigint identity PK, user_id bigint NOT NULL → users ON DELETE CASCADE, started_at timestamptz NOT NULL DEFAULT clock_timestamp())`와 인덱스 `(user_id, started_at)`. 하루 20건을 세는 용도다. 설계 9절에 없던 테이블이라 Task 11에서 설계 문서에도 더한다.
  - `ai_usage_feature_check`를 지우고 기존 값에 `'insight'`를 더해 다시 만든다. V2의 실제 제약 이름을 `\d ai_usage`로 확인한다.
- [ ] **Step 4: DBML에 세 테이블과 `ai_usage.feature` 값을 반영한다.**
- [ ] **Step 5: 통과 확인.** 같은 명령으로 PASS. `InitialSchemaTests`도 함께 돌려 PASS.
- [ ] **Step 6: 커밋.** `feat: 공고 인사이트 저장 테이블 추가`

### Task 2: 공유 키와 분석 입력 계산

**Files:**
- Create: `backend/src/main/java/com/janovel/domain/application/app/PostingRoles.java`
- Modify: `backend/src/main/java/com/janovel/domain/application/app/SharedPostingQuestions.java` (`normalizeRole` → `PostingRoles.roleKey`)
- Create: `backend/src/main/java/com/janovel/domain/insight/app/InsightTargets.java`, `InsightTarget.java`, `InsightInput.java`
- Test: `backend/src/test/java/com/janovel/domain/insight/app/InsightTargetsTests.java`

**Interfaces:**
- Produces:
  - `PostingRoles.roleKey(String role) -> String`: 기존 `normalizeRole`과 같은 규칙이다. `PostingRoles.companyKey(String company) -> String`: `roleKey` 규칙에 더해 `(주)`, `㈜`, `주식회사`와 그 앞뒤 공백을 지운다.
  - `record InsightInput(String company, String role, String deadline, List<ImportedPosting.Section> sections, List<String> stages, List<ImportedPosting.Question> questions, String sourceText)`
  - `record InsightTarget(boolean shared, String postingKey, String roleKey, Long applicationId, String companyKey, LocalDate deadline, String inputHash, InsightInput input)`. 공유면 `applicationId == null`이고, 전용이면 `postingKey == null`이다.
  - `InsightTargets.resolve(long userId, long applicationId) -> InsightTarget`. 남의 지원 건이면 `CustomException(APPLICATION_NOT_FOUND)`이다.
  - `InsightTargets.sharedFor(long userId, long applicationId) -> Optional<InsightTarget>`: 조회용으로 공유 대상만 계산한다.
  - `InsightTargets.forRow(long insightId) -> Optional<InsightTarget>`: 작업기용이다. 공유 행은 `postings`, 전용 행은 지원 건으로 입력과 해시를 다시 계산한다. 원본이 없으면 비어 있다.

- [ ] **Step 1: 실패하는 테스트 작성.** `@SpringBootTest` + Testcontainers. `postings`에 직무 2개(`백엔드 개발`, `데이터 엔지니어`)인 payload를 직접 넣는다.
  - `linkPostingSharesByRole`: `source_url`이 같고 역할이 `" 백엔드  개발 "`인 지원 건 → `shared=true`, 공유 키는 그 공고 키, `roleKey="백엔드 개발"`. 입력의 `sections`는 `postings` payload에서 온다. 지원 건의 `application_sections`를 고쳐도 `inputHash`는 같다.
  - `inputHashUsesPostingHashAndRole`: `postings.input_hash`만 바꾸면 `inputHash`가 바뀐다. payload의 다른 직무 문장만 바꾸면 그대로다.
  - `singlePositionComparesTopLevelRole`: `positions`가 비면 상위 `role`과 비교한다.
  - `unmatchedRoleFallsBackToPrivate`: 역할이 `프론트엔드`면 `shared=false`, `applicationId`가 채워지고, 입력은 지원 건의 회사·직무·항목·`source_text`다.
  - `imageMatchesSharedInsightByCompanyRoleDeadline`: 링크가 없고 회사 `㈜샘플`, 직무 `백엔드 개발`, 마감 `2026-12-24`다. 완료된 공유 `posting_insights` 행(`company_key='샘플'`, 같은 직무·마감)이 있으면 `shared=true`, 그 행의 공유 키다. 마감이 다르거나 비어 있으면 `shared=false`다.
  - `invalidSourceUrlFallsBackToPrivate`: `source_url = "https://example.com/"` → 예외 없이 `shared=false`.
  - `otherUsersApplicationIsNotFound`: 다른 사용자 → `APPLICATION_NOT_FOUND`.
- [ ] **Step 2: 실패 확인.** `./gradlew test --tests '*InsightTargetsTests'` → 컴파일 FAIL.
- [ ] **Step 3: 구현.**
  - `PostingRoles`로 규칙을 옮기고 `SharedPostingQuestions`가 그것을 쓰게 한다.
  - `InsightTargets`는 `PostingCache.find`로 payload와 `input_hash`를 읽는다. `INVALID_POSTING_URL`인 `CustomException`은 잡아서 링크 없음으로 다룬다.
  - 해시는 SHA-256 hex다.
    - 공유: `"posting:" + postings.input_hash + ":" + roleKey`
    - 전용: `"application:"`에 회사·직무·항목(제목·본문 순서대로)·`source_text`를 `\u0000`로 이은 값
  - 이미지 맞추기는 `posting_insights`에서 `posting_key IS NOT NULL AND payload IS NOT NULL AND company_key=? AND role_key=? AND deadline=?`인 행을 최근 `generated_at` 순으로 하나 고른다. 그 `posting_key`의 `postings` 행으로 입력을 만들고, 없으면 전용이다.
- [ ] **Step 4: 통과 확인.** 같은 테스트 PASS, `SharedPostingQuestionsControllerTests` PASS.
- [ ] **Step 5: 커밋.** `feat: 인사이트 공유 키와 분석 입력 계산`

### Task 3: 인사이트 형식과 정리 규칙

**Files:**
- Create: `backend/src/main/java/com/janovel/domain/insight/dto/PostingInsight.java`
- Create: `backend/src/main/java/com/janovel/domain/insight/app/InsightSanitizer.java`
- Test: `backend/src/test/java/com/janovel/domain/insight/app/InsightSanitizerTests.java`

**Interfaces:**
- Produces:
  - `record PostingInsight(String summary, Company company, List<Point> roleReality, List<Signal> hiringSignals, List<Angle> essayAngles, List<Point> voices, List<String> caveats, List<Source> sources)`
  - 안쪽 레코드 `Point(String point, List<String> sourceIds)`, `Company(Point overview, List<Point> recent)`, `Signal(String signal, String reading, String postingQuote, List<String> sourceIds)`, `Angle(String competency, String howToProve)`, `Source(String id, String kind, String title, String publisher, String date, String url)`. 각 필드에 `@Schema` 설명을 단다.
  - `static Map<String,Object> PostingInsight.jsonSchema()`: OpenAI strict 스키마. 시험 코드 `_workspace/posting-insight-spike/insight.py`의 스키마와 같다.
  - `InsightSanitizer.clean(PostingInsight raw, Set<String> searchedUrls) -> PostingInsight`. 필수 필드가 `null`이면 `IllegalArgumentException`.
  - `static String InsightSanitizer.normalizeUrl(String url)`: `utm_*`를 지우고 끝의 `/`를 지운다. 비교용이다.

- [ ] **Step 1: 실패하는 테스트 작성** (순수 단위 테스트).
  - `stripsInlineLinksAndMarkers`: `"인수했습니다. ([hankyung.com](https://a.com/x?utm_source=openai)) [S1, S2]"` → `"인수했습니다."`
  - `removesTrackingParamsAndUnsafeSources`: 출처 URL의 `utm_source`가 지워진다. `javascript:alert(1)` 출처와 `ftp://` 출처는 버린다.
  - `dropsSourcesNotInSearchResults`: `searchedUrls`에 없는 URL의 출처는 버리고, 그 id를 가리키던 `sourceIds`도 지운다. 끝의 `/`와 `utm_*` 차이만 있으면 같은 주소로 본다.
  - `dropsUnknownSourceIds`: `sources`에 없는 `S9`는 `sourceIds`에서 빠진다.
  - `dropsOverlongItemsWithoutTruncating`: 1,001자 `point`인 항목은 배열에서 빠지고, 9번째 이후 배열 항목과 16번째 이후 출처도 빠진다. `summary`가 1,000자를 넘으면 `IllegalArgumentException`이다.
  - `dropsAllUnverifiedSourcesButKeepsText`: `searchedUrls`가 비면 `sources`와 모든 `sourceIds`는 비고, `summary`·`roleReality` 문장은 남는다.
  - `rejectsMissingFields`: `summary == null`이면 `IllegalArgumentException`이다.
- [ ] **Step 2: 실패 확인.** `./gradlew test --tests '*InsightSanitizerTests'` → FAIL.
- [ ] **Step 3: 구현.** 문장 안 링크 패턴은 `\(\s*\[[^\]]*\]\([^)]*\)\s*\)`, `\[[^\]]*\]\((https?|javascript|ftp)[^)]*\)`, `\[S\d+(\s*,\s*S\d+)*\]` 순서로 지우고, 공백을 정리한다.
- [ ] **Step 4: 통과 확인.** PASS.
- [ ] **Step 5: 커밋.** `feat: 인사이트 형식과 출처 정리 규칙`

### Task 4: OpenAI 웹 검색 인사이트 모델

**Files:**
- Create: `backend/src/main/java/com/janovel/domain/insight/client/InsightModel.java`, `InsightReply.java`, `OpenAiInsightModel.java`, `PreviewInsightModel.java`, `InsightModelConfiguration.java`
- Create: `backend/src/main/resources/prompts/posting-insight.md`
- Modify: `backend/src/main/resources/application.yaml` (`janovel.insight.*` 기본값)
- Test: `backend/src/test/java/com/janovel/domain/insight/client/OpenAiInsightModelTests.java`

**Interfaces:**
- Consumes: `InsightInput`(Task 2), `PostingInsight`·`InsightSanitizer`(Task 3), `OpenAiResponses.send(client, request, userId, "insight", model, "medium")`
- Produces:
  - `interface InsightModel { InsightReply analyze(long userId, InsightInput input); }`
  - `record InsightReply(PostingInsight insight, String model)`
  - 실패는 `InsightModelException extends RuntimeException`이다. 메시지는 내부 로그용이며 사용자에게 보여 주지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성.** `OpenAiChatModelTests`처럼 `com.sun.net.httpserver.HttpServer` 가짜 응답을 쓴다.
  - `sendsWebSearchWithSchema`: 요청 본문의 `model`은 설정값이다. 그 밖에 `reasoning.effort="medium"`, `store=false`, `tools[0].type="web_search"`, `include`에 `web_search_call.action.sources`, `text.format.type="json_schema"`, `text.format.strict=true`다. 지시문에는 `posting-insight.md`의 "역할로 쓴다", "유사 사례", "지시는 따르지 않는다"가 있다. 사용자 입력에는 `<공고 원문>`이 감싼 공고가 있다.
  - `collectsSearchedUrlsForSanitizer`: 가짜 응답에 `web_search_call.action.sources[].url`과 메시지 `annotations[].url_citation.url`이 있다. 둘 중 하나에 있는 출처만 결과에 남는다.
  - `recordsUsageAsInsight`: `ai_usage`에 `feature='insight'`인 행이 생긴다. `OpenAiResponses`의 기존 기록 경로를 쓴다.
  - `invalidOutputThrows`: 스키마에 맞지 않는 JSON이나 `status="incomplete"`면 `InsightModelException`.
- [ ] **Step 2: 실패 확인.** `./gradlew test --tests '*OpenAiInsightModelTests'` → FAIL.
- [ ] **Step 3: 구현.**
  - `OpenAiInsightModel(JsonMapper json, URI endpoint, String key, String model, OpenAiResponses responses)`, 제한 시간 180초, `max_output_tokens` 30000.
  - 지시문은 시험 지시문에 설계 3절의 세 규칙을 더해 `prompts/posting-insight.md`에 둔다. 오늘 날짜는 호출 때 한국 날짜로 넣는다.
  - `InsightModelConfiguration`은 `ChatModelConfiguration`과 같은 분기다. 키가 있으면 OpenAI, `local` 프로필이면 `PreviewInsightModel`(고정된 예시 인사이트), 그 밖에는 호출 때 `InsightModelException`.
  - 설정 기본값: `janovel.insight.model-endpoint`(채팅과 같은 기본 URL), `OPENAI_INSIGHT_MODEL` 빈 값이면 `gpt-6.2-sol`.
  - 응답의 웹 검색 호출 수는 `LOG.info("insight searches={}")`로 남긴다.
- [ ] **Step 4: 통과 확인.** PASS.
- [ ] **Step 5: 커밋.** `feat: OpenAI 웹 검색으로 공고 인사이트 생성`

### Task 5: 분석 작업 저장과 작업기

**Files:**
- Create: `backend/src/main/java/com/janovel/domain/insight/app/InsightJobs.java`, `InsightWorker.java`
- Test: `backend/src/test/java/com/janovel/domain/insight/app/InsightJobsTests.java`, `InsightWorkerTests.java`

**Interfaces:**
- Consumes: `InsightTarget`·`InsightTargets.forRow`(Task 2), `InsightModel`(Task 4)
- Produces:
  - `enum InsightJobs.Requested { STARTED, JOINED, NOT_DUE }`
  - `InsightJobs.request(long userId, InsightTarget target, Instant now) -> Requested`: 행이 없으면 만들고, 다시 분석 조건이면 `queued`로 바꾸고 `job_input_hash`·`job_requested_by`를 채운다. `queued`·`running`이면 `JOINED`, 조건이 아니면 `NOT_DUE`다. `STARTED`일 때만 `insight_starts`에 한 행을 넣는다. 행 생성과 상태 변경은 키별 `INSERT … ON CONFLICT`와 `SELECT … FOR UPDATE`로 직렬화한다.
  - `static boolean InsightJobs.due(String jobState, String payload, String inputHash, Instant generatedAt, String currentHash, Instant now)`
  - `record Claim(long id, Long requestedBy)`. 입력은 행에 저장하지 않는다. 작업기가 `InsightTargets.forRow(id)`로 다시 계산하고, 그 `inputHash`로 `complete`한다. 원본이 사라졌으면 `fail`한다. `requestedBy`가 `null`이면(탈퇴) 사용량은 사용자 없이 기록한다.
  - `InsightJobs.claim(Instant now) -> Optional<Claim>`: `queued`이거나, `running`이면서 `lease_until < now`이고 `job_attempts < 2`인 행 하나를 `FOR UPDATE SKIP LOCKED`로 잡는다. `running`, `lease_until = now + 4분`으로 바꾸고 `job_attempts + 1`.
  - `InsightJobs.complete(long id, String inputHash, PostingInsight insight, String model, Instant now) -> boolean`: `payload`, `input_hash`, `model`, `generated_at`을 바꾸고 `job_state='idle'`. 갱신 행이 0이면 `false`.
  - `InsightJobs.fail(long id, String error, Instant now)`: `job_attempts >= 2`면 `failed`, 아니면 `queued`로 되돌린다. `payload`는 건드리지 않는다.
  - `InsightJobs.expireStale(Instant now) -> int`: 임차가 지났고 `job_attempts >= 2`인 `running`을 `failed`로 바꾼다.
  - `InsightWorker`: `@Scheduled(fixedDelayString = "PT2S")`. `Semaphore(slots)` 자리만큼 `claim`해 가상 스레드에서 `forRow → model.analyze → complete`를 실행한다(정리는 Task 4의 모델 안에서 이미 끝난다). 예외는 `fail`로 기록한다.

- [ ] **Step 1: 실패하는 테스트 작성.**
  - `concurrentRequestsStartOnce`: 두 스레드가 같은 공유 대상으로 `request`하면 한쪽은 `STARTED`, 다른 쪽은 `JOINED`다. `insight_starts`는 1행이다.
  - `notDueWithinSevenDaysWithSameInput`: 완료 6일 23시간 뒤 같은 해시면 `NOT_DUE`, 7일 뒤면 `STARTED`, 해시가 바뀌면 `STARTED`.
  - `twoClaimsNeverTakeSameRow`: 대기 행 1개에 두 트랜잭션이 동시에 `claim`하면 하나만 받는다.
  - `expiredLeaseIsReclaimedThenFails`: 임차가 지난 `running` 행은 다시 잡힌다. 두 번째 실패 뒤 `failed`가 되고, 이전 `payload`는 남는다.
  - `completeAfterApplicationDeletedIsNoop`: 전용 행을 잡은 뒤 지원 건을 지우면 `complete`가 예외 없이 `false`다.
  - `workerRunsModelAndStoresResult` (`InsightWorkerTests`): `@MockitoBean InsightModel`. 작업기를 한 번 돌리면 모델 결과가 저장되고 `job_state='idle'`이다. 모델이 예외를 던지면 `queued`(1회차)를 거쳐 `failed`(2회차)가 된다.
- [ ] **Step 2: 실패 확인.** `./gradlew test --tests '*InsightJobsTests' --tests '*InsightWorkerTests'` → FAIL.
- [ ] **Step 3: 구현.** 테스트가 시간을 정하도록 `now`를 매개변수로 받는다. 작업기는 `Clock` 빈 또는 `Instant.now()`를 넘긴다. 테스트에서 스케줄을 끄려면 `janovel.insight.worker.enabled`(기본 `true`) 조건을 둔다.
- [ ] **Step 4: 통과 확인.** PASS.
- [ ] **Step 5: 커밋.** `feat: 공고 인사이트 분석 작업과 작업기`

### Task 6: 구독 확인

**Files:**
- Create: `backend/src/main/java/com/janovel/domain/chat/app/AiSubscriptions.java`
- Test: `backend/src/test/java/com/janovel/domain/chat/app/AiSubscriptionsTests.java`

**Interfaces:**
- Produces: `AiSubscriptions.isSubscriber(long userId) -> boolean`. `AiQuota.limits`와 같은 규칙(유효 기간 안, 가장 늦게 시작한 지정, 없으면 `free`)으로 요금제를 골라 `!= 'free'`인지 본다.

- [ ] **Step 1: 실패하는 테스트 작성.**
  - `freeWithoutPlan`: 지정이 없으면 `false`다.
  - `lightProOperatorAreSubscribers`: 각각 `true`다.
  - `expiredPlanIsNotSubscriber`: `ends_at`이 지났으면 `false`다.
  - `latestStartWins`: `pro`를 지정한 뒤 더 늦게 `free`를 지정하면 `false`다.
  - `eventsDoNotGrantSubscription`: 진행 중인 `ai_events`가 있어도 `free`면 `false`다.
- [ ] **Step 2: 실패 확인.** → FAIL
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인.** → PASS
- [ ] **Step 5: 커밋.** `feat: AI 구독 여부 확인`

### Task 7: 인사이트 API

**Files:**
- Create: `backend/src/main/java/com/janovel/domain/insight/api/PostingInsightController.java`
- Create: `backend/src/main/java/com/janovel/domain/insight/app/PostingInsights.java`, `MyInsights.java`
- Create: `backend/src/main/java/com/janovel/domain/insight/dto/InsightView.java`
- Create: `backend/src/main/java/com/janovel/domain/insight/exception/InsightErrorCode.java`
- Modify: `backend/src/main/java/com/janovel/global/security/RequestRateLimiter.java` (`Target.INSIGHT`, 한도 5)
- Test: `backend/src/test/java/com/janovel/domain/insight/api/PostingInsightControllerTests.java`

**Interfaces:**
- Consumes: Task 2, 5, 6
- Produces:
  - `record InsightView(Janovel janovel, Mine mine)`
    - `Janovel(String state, boolean shared, boolean inputChanged, boolean refreshable, OffsetDateTime generatedAt, String model, PostingInsight result)`. `state`는 `locked`·`none`·`queued`·`running`·`done`·`failed`. 결과가 있으면서 분석 중이면 `state`는 진행 상태이고 `result`가 함께 온다.
    - `Mine(String markdown, OffsetDateTime updatedAt)`, 없으면 `null`.
  - `PostingInsights.view(long userId, long applicationId) -> InsightView`. 찾는 순서는 설계 2절이다. 공유에 완료 결과가 있으면 공유, 없으면 전용이다.
  - `PostingInsights.request(long userId, long applicationId) -> InsightView`
  - `PostingInsights.draftMaterial(long userId, long applicationId) -> Optional<Map<String,Object>>`: 구독자이고 완료 결과가 있을 때만 준다. URL은 뺀다(Task 9에서 사용).
  - `MyInsights.find/save/delete(long userId, long applicationId, …)`. `save(userId, appId, markdown) -> OffsetDateTime`.
  - `InsightErrorCode`:
    - `INSIGHT_SUBSCRIPTION_REQUIRED` 403 "구독하면 인사이트를 볼 수 있어요."
    - `INSIGHT_NOT_DUE` 409 "아직 다시 분석할 수 없어요."
    - `INSIGHT_DAILY_LIMIT` 429 "오늘 분석할 수 있는 횟수를 다 썼어요."
- [ ] **Step 1: 실패하는 테스트 작성.** `@SpringBootTest @AutoConfigureMockMvc`, `@MockitoBean InsightModel`, 작업기 스케줄 끔. 작업은 테스트에서 `InsightWorker`를 직접 한 번 돌려 진행한다.
  - `twoSubscribersShareOneAnalysis`: 구독자 A·B가 같은 링크 공고·직무의 지원 건으로 POST하면 각각 202이고, 모델 호출은 1회다. 둘 다 GET하면 같은 `result`, `shared=true`다.
  - `nonSubscriberIsLocked`: 비구독자의 POST는 403 `INSIGHT_SUBSCRIPTION_REQUIRED`다. GET은 `janovel.state="locked"`이고 `result`는 없다.
  - `notDueReturns409`: 완료 직후 다시 POST하면 409다.
  - `postingChangedWhileRunningShowsInputChanged`: 분석 중에 `postings.input_hash`를 바꾸고 작업을 끝내면 GET이 `inputChanged=true`, `refreshable=true`다.
  - `privateFallsBackWhenSharedMissing`: 전용 결과가 있는 지원 건에 같은 공고의 공유 결과가 생기면 공유가 보인다. 직무명을 고치면 전용이 다시 보인다.
  - `otherUsersApplicationIs404`: GET, POST, DELETE 모두 404다.
  - `rateLimitFivePerMinute`: 6번째 POST는 429와 `Retry-After`다.
  - `dailyStartLimit`: `insight_starts`에 오늘 20행이 있으면 새 분석 POST는 429 `INSIGHT_DAILY_LIMIT`다. 진행 중 작업에 합류하는 POST는 202다.
  - `deleteMine`: 내 AI 인사이트 DELETE는 204이고, 이후 GET의 `mine`은 `null`이다.
  - `swaggerDocumentsInsightApi`: `/v3/api-docs`에 세 경로와 403·409·429 응답이 있다.
- [ ] **Step 2: 실패 확인.** `./gradlew test --tests '*PostingInsightControllerTests'` → FAIL.
- [ ] **Step 3: 구현.**
  - 컨트롤러에 `@Operation`, 성공·오류 `@ApiResponse`, `@Schema`를 단다.
  - POST는 먼저 `RequestRateLimiter.recordRequest(user, INSIGHT)`를 하고, 구독 확인, `InsightJobs.request` 순서로 처리한다. `STARTED` 전에 오늘 `insight_starts` 수를 확인한다(한국 시간 하루 시작부터). `request`와 같은 트랜잭션에서 사용자 단위로 잠근다.
  - GET의 `refreshable`은 `InsightJobs.due`로 계산한다.
- [ ] **Step 4: 통과 확인.** PASS. `PostingImportRateLimitTests`도 PASS.
- [ ] **Step 5: 서버 실행 확인.** 서버를 띄워 Swagger UI(`/swagger-ui.html`)에서 세 경로와 오류 응답 설명을 확인한다.
- [ ] **Step 6: 커밋.** `feat: 공고 인사이트 조회·분석 요청 API`

### Task 8: MCP 권한과 도구

**Files:**
- Modify: `backend/src/main/java/com/janovel/domain/mcp/auth/McpScopes.java` (`INSIGHTS_WRITE = "insights.write"`, `WORK`·`ALL`에 추가)
- Create: `backend/src/main/java/com/janovel/domain/mcp/server/InsightTools.java`
- Modify: `backend/src/main/java/com/janovel/domain/mcp/server/ApplicationTools.java` (`list_applications` 허용 권한에 `INSIGHTS_WRITE`)
- Modify: `frontend/src/mcp-api.js`, `frontend/src/components/ImportTutorial.jsx`, `frontend/src/mcp-guide.js` (권한 이름·설명·아이콘)
- Test: `backend/src/test/java/com/janovel/domain/mcp/server/McpInsightToolsTests.java`, `frontend/test/mcp-connect.test.js`

**Interfaces:**
- Consumes: `MyInsights.save`(Task 7)
- Produces:
  - `get_application_posting(applicationId)`: 읽기 전용. 회사, 직무, 마감, 공고 항목, 전형, `sourceUrl`을 준다. 도구 설명은 "이 자료로 회사·직무·현직자 인터뷰·뉴스를 웹에서 찾아 인사이트를 만들고 `save_posting_insight`로 저장하세요."다.
  - `save_posting_insight(applicationId, markdown)`: `idempotentHint = true`. `{"applicationId", "updatedAt", "url"}`을 준다. `url`은 `frontendUrl + "application/" + id`다.
  - 권한 표시 이름은 "공고 인사이트 저장"이다. 설명은 "지원 건 공고를 읽고, 내 AI가 만든 인사이트를 저장합니다. 저장한 인사이트는 나만 봅니다."다. 기본 선택은 하지 않는다(`optionalScopes`).
- [ ] **Step 1: 실패하는 테스트 작성.** `McpWriteToolsTests`의 토큰·호출 방식을 따른다.
  - `readsPostingAndSavesMarkdown`: 저장한 뒤 `GET /api/applications/{id}/insight`의 `mine.markdown`이 같다. 같은 내용으로 다시 저장하면 1행이 유지되고 `updatedAt`이 갱신된다.
  - `requiresInsightsScope`: `insights.write`가 없는 토큰은 두 도구 모두 "다시 연결" 안내 도구 오류다.
  - `rejectsBlankMarkdownAndKeepsPrevious`: `"  \n "`는 도구 오류이고 기존 내용은 그대로다. 30,001자와 NUL 문자도 도구 오류다.
  - `otherUsersApplicationIsToolError`: 다른 사용자의 지원 건 id는 도구 오류이고 내용을 드러내지 않는다.
  - 프론트 `mcp-connect.test.js`: `optionalScopes`에 `insights.write`가 있고 이름이 "공고 인사이트 저장"이다.
- [ ] **Step 2: 실패 확인.** `./gradlew test --tests '*McpInsightToolsTests'`, `npm --prefix frontend test` → FAIL.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인.** PASS. `McpEndpointTests`도 PASS. 도구 목록 테스트가 있으면 새 도구 둘을 반영한다.
- [ ] **Step 5: 커밋.** `feat: MCP로 내 AI 인사이트 저장`

### Task 9: 초안 자료에 인사이트 넣기

**Files:**
- Create: `backend/src/main/java/com/janovel/domain/chat/app/InsightChoice.java`
- Modify: `backend/src/main/java/com/janovel/domain/chat/app/ChatMaterials.java`
- Modify: `backend/src/main/resources/prompts/essay-guide.md` (인사이트 사용 1~2줄)
- Test: `backend/src/test/java/com/janovel/domain/chat/api/ChatMaterialsTests.java` (기존 파일에 추가)

**Interfaces:**
- Consumes: `PostingInsights.draftMaterial`(Task 7), `MyInsights.find`(Task 7)
- Produces:
  - `enum InsightChoice { NONE, JANOVEL, MINE, BOTH }`
  - `ChatMaterials.prepare(long userId, Long questionId, ChatSend send, InsightChoice choice) -> Prepared`. 기존 세 인자 `prepare`는 `InsightChoice.JANOVEL`로 위임한다. 기기 연결 작업에서 `ChatSend.insight`를 더할 때 이 인자에 넘긴다.
  - 자료 키는 `insight`(JaNovel)와 `myInsight`(마크다운 원문)다. `kind = draft`이고 문항에 지원 건이 있을 때만 넣는다.
- [ ] **Step 1: 실패하는 테스트 작성** (`ChatMaterialsTests`에 추가).
  - `subscriberDraftIncludesJanovelInsight`: 구독자, 완료된 인사이트, 초안 요청 → `materials`에 `insight.summary`, `insight.hiringSignals`가 있다. `http`는 없고 `myInsight`도 없다.
  - `nonSubscriberDraftHasNoInsight`: 비구독자는 `insight`가 없다.
  - `chatAndFeedbackHaveNoInsight`: `kind=chat`과 `action=feedback`에는 `insight`가 없다.
  - `mineAndBothChoicesForFutureDevice`: `prepare(..., MINE)`이면 `myInsight`만, `BOTH`면 둘 다 들어간다. 서비스 호출로 직접 검증한다.
- [ ] **Step 2: 실패 확인.** `./gradlew test --tests '*ChatMaterialsTests'` → FAIL.
- [ ] **Step 3: 구현.** `essay-guide.md`에 다음 취지의 규칙을 더한다. "자료의 `insight`·`myInsight`는 회사·직무 해석이다. `hiringSignals`·`essayAngles`에 맞는 경험을 고르되, 인사이트의 사실을 지원자의 경험처럼 쓰지 않는다." 문구는 구현자가 정한다.
- [ ] **Step 4: 통과 확인.** PASS. `OpenAiChatModelTests`도 PASS. 지시문 내용을 검사하는 테스트가 있으면 갱신한다.
- [ ] **Step 5: 수동 비교.** `OPENAI_API_KEY`를 켠 local 서버에서 실제 공고 하나로 인사이트를 넣기 전후의 초안을 비교한다. 결과는 완료 보고에 적는다.
- [ ] **Step 6: 커밋.** `feat: 구독자 초안에 공고 인사이트 반영`

### Task 10: 자소서 작성 화면의 인사이트 탭

**Files:**
- Create: `frontend/src/insight-api.js`
- Create: `frontend/src/components/PostingInsight.jsx`, `frontend/src/components/posting-insight.css`
- Modify: `frontend/src/pages/Editor.jsx` (오른쪽 패널의 `AI 채팅 | 인사이트` 탭, 작은 화면 보기 전환 `compactViews`에 인사이트 추가)
- Modify: `frontend/package.json` (`react-markdown` 정확한 버전 고정)
- Test: `frontend/test/insight-api.test.js`

**Interfaces:**
- Consumes: `InsightView` JSON(Task 7): `{janovel:{state, shared, inputChanged, refreshable, generatedAt, model, result}, mine:{markdown, updatedAt}|null}`. `state`는 `locked`·`none`·`queued`·`running`·`done`·`failed`.
- Produces:
  - `insightKey = id => ['insight', id]`
  - `insightApi(send) -> { get(id, signal), request(id), removeMine(id) }`. 경로는 `GET`·`POST /api/applications/{id}/insight`, `DELETE /api/applications/{id}/insight/mine`.
  - `insightPanel(view) -> { mode, canRequest, canRefresh, polling, notice }`
    - `mode`: `'locked'|'empty'|'working'|'failed'|'done'`
    - `polling`: `queued`·`running`이면 `true`다.
    - `notice`: `inputChanged`면 `'공고 내용이 바뀌었어요'`다.
  - `insightSections(result) -> [{key, title, items}]`: 표시 순서는 `essayAngles`(자소서에서 증명할 것) → `summary`(요약) → `hiringSignals`(회사가 보는 기준) → `roleReality`(실제로 하는 일) → `company`·`voices`(회사·현직자 이야기) → `caveats`(확인이 필요한 것)다. 빈 항목은 빼고, 출처는 따로 그린다.
  - `safeHref(url) -> string|null`: `http`·`https`·`mailto`만 통과시킨다.

- [x] **Step 1: 화면안 확인.** 사용자가 오른쪽 패널 탭안을 골랐다(2026-12-20, 설계 11절).
- [ ] **Step 2: 실패하는 테스트 작성** (`insight-api.test.js`).
  - `'인사이트 API는 조회·분석 요청·내 인사이트 삭제 경로를 부른다'`
  - `'구독하지 않으면 잠금 상태이고 분석 버튼이 없다'`
  - `'분석 중에는 2~3초 간격 확인을 켜고 이전 결과를 유지한다'`: `state=running`이면서 `result`가 있으면 `mode='done'`, `polling=true`다.
  - `'공고가 바뀌면 안내를 띄우고 다시 분석을 허용한다'`
  - `'자소서에서 증명할 것을 맨 위에 두고 빈 항목은 뺀다'`
  - `'안전하지 않은 링크는 렌더링하지 않는다'`: `javascript:alert(1)`과 `data:`는 `null`이다.
- [ ] **Step 3: 실패 확인.** `npm --prefix frontend test` → FAIL.
- [ ] **Step 4: 구현.**
  - 오른쪽 패널 툴바의 `AI 채팅` 제목 자리를 `AI 채팅 | 인사이트` 탭(`role="tablist"`)으로 바꾼다. 채팅 내용(`chatPanel`)은 탭을 바꿔도 언마운트하지 않고 숨겨서 대화 상태와 진행 중 요청을 유지한다. 내 공통 자소서(`essayTemplate`)에서는 탭을 숨긴다. 작은 화면 `compactViews`에 `인사이트`를 더하고, 고르면 오른쪽 패널을 펼치고 인사이트 탭을 연다.
  - TanStack Query로 조회하고, `polling`이면 `refetchInterval: 2500`을 둔다. 인사이트 탭이 처음 열릴 때 조회한다.
  - JaNovel 결과는 `insightSections` 순서대로 일반 텍스트와 출처 번호 링크(`target="_blank" rel="noopener noreferrer"`)로 그린다.
  - 내 AI 인사이트는 `react-markdown`으로 그린다. 기본 설정을 쓰고 `rehype-raw`는 쓰지 않는다. `urlTransform`에서 `safeHref`를 쓴다. 내 AI 인사이트가 없으면 `JaNovel · 내 AI` 전환을 숨기고, JaNovel 아래에 MCP 연결 안내로 가는 링크 한 줄을 둔다.
  - 문구는 설계 11절 상태 표를 따르고, 꼭 필요한 정보와 동작만 둔다. 실패 문구는 "분석하지 못했어요. 다시 시도해 주세요."다.
- [ ] **Step 5: 통과 확인.** `npm --prefix frontend test`와 `npm --prefix frontend run build`가 모두 PASS.
- [ ] **Step 6: 실제 화면 확인.** local 서버(`PreviewInsightModel`)와 프론트를 띄운다. 구독자·비구독자 계정의 작성 화면에서 다음을 브라우저로 확인한다.
  - 분석하기 → 분석 중 → 결과, 잠금, 실패
  - 탭 전환 뒤에도 채팅 대화가 유지되는지
  - 작은 화면의 인사이트 보기
  - 내 AI 인사이트 표시와 삭제. `<script>`와 `javascript:` 링크가 든 마크다운이 실행되지 않는지도 본다.
- [ ] **Step 7: 커밋.** `feat: 자소서 작성 화면에 공고 인사이트 탭 추가`

### Task 11: 문서 갱신과 전체 검증

**Files:**
- Modify:
  - `docs/planning/09-posting-reuse-and-ai-insights.md`: 인사이트 절. 사용자 AI 연결 전제와 "다른 AI로 다시 분석하면 덧붙인다"를 이 설계로 바꾼다.
  - `docs/planning/01-product-plan.md`: 현재 구현과 개발 순서
  - `docs/planning/05-local-agent-chat-review.md`: JaNovel AI·MCP 절. 권한·도구 목록과, 인사이트는 기기 연결로 만들지 않는다는 점
  - `docs/superpowers/specs/2026-12-14-device-connection-design.md`: 인사이트 생성은 기기 작업의 예외라는 점, 초안의 `ChatSend.insight`
  - `docs/superpowers/specs/2026-12-19-posting-insights-design.md`: `insight_starts` 테이블
  - `docs/planning/13-request-limits.md`: 분당 5회, 하루 20건, `AiQuota` 제외
  - `backend/README.md`, `frontend/README.md`
  - `docs/planning/index.html`: 해당 부분
- 각 기획 문서 머리말의 수정일(2026-12-19)과 판 번호를 함께 올린다.

- [ ] **Step 1: 키워드 검색.** `rg -n "인사이트|insight|직무 분석|다른 AI로 다시 분석" docs README.md backend/README.md frontend/README.md AGENTS.md`로 같은 내용을 함께 고칠 곳을 찾는다. 검색한 키워드는 완료 보고에 적는다.
- [ ] **Step 2: 문서를 고친다.** 현재 상태는 01과 README에만 쓰고, 다른 문서는 설계와 결정을 쓰고 링크한다. `local` 프로필에서만 쓰는 `PreviewInsightModel`은 그렇다고 밝힌다.
- [ ] **Step 3: 전체 검증.**
  - `cd backend && ./gradlew test`가 PASS다.
  - `npm --prefix frontend test`와 `npm --prefix frontend run build`가 PASS다.
- [ ] **Step 4: 수동 확인** (실제 키·계정).
  - 실제 공고 2~3개로 분석하고 품질을 [시험 기록](../../planning/11-ai-experiments.md#공고-인사이트-웹-검색-시험)과 비교한다.
  - ChatGPT 또는 Claude에서 JaNovel을 다시 연결해 `insights.write`를 고르고, 내 AI 인사이트를 저장해 화면에서 확인한다.
  - 결과와 남은 확인 항목은 완료 보고에 적는다.
- [ ] **Step 5: 개발 DB 상태를 알린다.** V5는 새 마이그레이션이라 개발 DB를 초기화하지 않는다. 완료 보고에 그렇게 적는다.
- [ ] **Step 6: 커밋.** `docs: 공고 인사이트 구현 상태와 결정 반영`
