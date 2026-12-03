# 공고 추출 결과 재사용 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 같은 링크 공고를 다시 가져오면 저장한 추출 결과를 바로 돌려준다. 기간이 지나면 원문만 다시 읽어 바뀌었을 때만 모델을 부르고, **다시 가져오기**로 새로 추출할 수 있게 한다.

**Architecture:**
- 새 서비스 `PostingImports`가 링크 가져오기 앞에서 `postings` 저장본을 조회한다. 같은 공고의 동시 요청은 하나의 추출로 묶는다.
- 기존 `PostingImportService`에는 모델을 부르기 직전에 입력 해시로 재사용 여부를 묻는 입구 하나만 더한다.
- 컨트롤러는 응답 헤더 `X-Posting-Reused`로 재사용 여부를 알린다. 프론트는 그 헤더를 보고 `이전에 가져온 공고예요`와 **다시 가져오기**를 보여 준다.

**Tech Stack:** Spring Boot 4.2, JdbcClient, PostgreSQL(Testcontainers), Mockito, React·Vite, `node:test`, Playwright 점검 스크립트

**Spec:** `docs/planning/09-posting-reuse-and-ai-insights.md`의 "추출 결과 재사용"과 "공통 공고와 개인 지원 건의 참조 구조"

## Global Constraints

- **대상:** 링크 공고(`POST /api/postings/import`)만 재사용한다. 이미지 공고는 저장하지 않는다.
- **공고 식별:** 문항 자동 채움과 같은 URL 정규화와 SHA-256 키를 쓴다. 지금 `SharedPostingQuestions` 안에 있는 정규화를 공용으로 뺀다.
- **바로 보여 주는 기간**
  - 다음 확인 시각은 확인 시각 + 6시간이다.
  - 상위 공고나 모집 직무 중 마감(`deadline` + `deadlineTime`, 시각이 없으면 그날 23:59, Asia/Seoul)이 확인 시각부터 24시간 안이면 + 1시간이다. 이미 지난 마감도 1시간이다.
- **기간이 지난 뒤:** 모델에 보낼 입력 해시와 추출기 버전이 같으면 모델을 부르지 않고, 저장한 결과를 돌려주며 확인 시각과 다음 확인 시각만 갱신한다.
- **다시 가져오기(`refresh: true`):** 저장본과 해시 비교를 모두 건너뛰고 모델을 부른다. 결과로 저장본을 바꾼다.
- **저장하지 않는 것:** 실패나 시간 초과는 저장하지 않으며 기존 행도 건드리지 않는다.
- **추출기 버전:** `"1:" + 설정된 공고 모델 ID`. 추출 규칙을 바꾸면 앞의 숫자를 올린다.
- **화면 문구:** `이전에 가져온 공고예요`, `다시 가져오기`
- **응답 헤더:** `X-Posting-Reused: true|false`
- **요청 본문:** `{url, refresh?}`. `refresh`를 생략하면 `false`다.
- **스키마**
  - V1의 `postings`를 아래 모양으로 바꾼다.
    - `posting_key char(64) PRIMARY KEY`, `posting_url text NOT NULL`
    - `payload jsonb NOT NULL`, `input_hash char(64) NOT NULL`, `extractor_version text NOT NULL`
    - `checked_at timestamptz NOT NULL`, `refresh_after timestamptz NOT NULL`
  - `posting_positions`, `applications.posting_position_id`와 그 인덱스·FK를 지운다.
  - DBML을 맞춘다. 개발 DB 초기화는 사용자 동의를 받은 뒤에 한다.
- **테스트와 커밋**
  - 백엔드 테스트에는 한국어 `@DisplayName`을 붙인다.
  - 커밋은 사용자가 요청할 때만 한다. 형식은 `<type>: <한국어 요약>`이고 Co-Authored-By 줄은 넣지 않는다.

## Review Focus

1. **같은 공고를 두 탭에서 동시에 처음 가져올 때.** 모델 호출이 1번이어야 하고 두 요청 모두 같은 결과를 받아야 한다.
   - Task 2: `같은 공고를 동시에 가져와도 추출은 한 번이다`
2. **추출 중 실패할 때.** 기간이 지난 저장본이 있는 상태에서 다시 읽다가 실패하면, 저장본의 다음 확인 시각을 늘리지 않고 오류를 그대로 돌려줘야 한다. 같은 키의 다음 요청은 다시 시도해야 한다.
   - Task 2: `추출에 실패하면 저장하지 않고 다음 요청은 다시 추출한다`
3. **추적 값만 다른 URL.** `utm_*`가 붙은 같은 공고는 같은 저장본을 써야 한다.
   - Task 2: `추적 값만 다른 주소는 같은 저장본을 쓴다`
4. **마감이 가까운 공고.** 마감이 오늘 밤인 공고는 1시간 뒤 다시 확인해야 한다. 모집 직무 중 하나만 마감이 가까워도 마찬가지다.
   - Task 2: `마감이 24시간 안이면 1시간 뒤 다시 확인한다`
5. **다시 가져오기와 일반 요청이 겹칠 때.** 진행 중인 추출이 있으면 다시 가져오기도 그 결과를 함께 받는다. 그 결과는 새 추출이므로 재사용 헤더는 `false`다.
   - Task 2: `진행 중인 추출이 있으면 다시 가져오기도 그 결과를 함께 받는다`

---

### Task 1: 공고 키 공용화와 모델 입력 확인 입구

**Files:**
- Create: `backend/src/main/java/com/janovel/domain/application/app/PostingKeys.java`
  - `SharedPostingQuestions`의 `normalizeUrl`, `isTrackingParameter`, `fingerprint`를 그대로 옮긴다.
  - `SharedPostingQuestions`는 이 클래스를 쓴다. 동작은 바꾸지 않는다.
- Modify: `backend/src/main/java/com/janovel/domain/application/app/PostingImportService.java`
- Modify: `backend/src/main/java/com/janovel/domain/application/client/PostingModelClient.java`
- Test: `backend/src/test/java/com/janovel/domain/application/app/PostingImportServiceTests.java`

**Interfaces:**
- Produces:
  - `PostingKeys.normalizeUrl(String url) -> String`: 잘못된 URL은 지금처럼 `INVALID_POSTING_URL`
  - `PostingKeys.key(String url) -> String`: 정규화 URL의 SHA-256 hex
  - `interface PostingImportService.InputCheck { Optional<ImportedPosting> reuse(String inputHash); }`
  - `record PostingImportService.Extraction(ImportedPosting posting, String inputHash, boolean reused)`
  - `PostingImportService.importPosting(String url, InputCheck check) -> Extraction`
    - 모델을 부르는 세 곳(`classifyText`, 조각이 있는 `classifyScreenshots`, 렌더링 캡처 `classifyScreenshots`) 직전에 입력 해시를 만들고 `check.reuse(hash)`를 묻는다.
    - 값이 있으면 모델을 부르지 않고 그 값을 `reused=true`로 돌려준다.
    - 해시는 SHA-256이고 대상은 본문 텍스트(또는 캡처 context)와 각 이미지 조각 바이트다. 구분자를 넣어 경계가 섞이지 않게 한다.
  - 기존 `importPosting(String url)`은 `importPosting(url, hash -> Optional.empty()).posting()`으로 남긴다.
  - `PostingModelClient.model() -> String`: 설정된 모델 ID

- [ ] **Step 1: 실패하는 테스트를 쓴다.** `PostingImportServiceTests`에 추가한다.
  - `입력 확인이 같은 해시에 저장본을 돌려주면 모델을 부르지 않는다`
    - 첫 호출의 `inputHash`를 받아 두고, 두 번째 호출의 check가 그 해시에만 저장본을 돌려주게 한다.
    - `verify(modelClient, times(1)).classifyText(...)`, `reused == true`
  - `본문이 바뀌면 입력 해시가 달라진다`
- [ ] **Step 2: 실패를 확인한다.** `cd backend && ./gradlew test --tests '*PostingImportServiceTests'`가 컴파일 실패해야 한다.
- [ ] **Step 3: 구현한다.** `PostingKeys`를 추출하고, 입력 확인 입구를 넣고, `model()`을 더한다.
- [ ] **Step 4: 통과를 확인한다.** `./gradlew test --tests '*PostingImportServiceTests' --tests '*SharedPostingQuestions*'`가 PASS여야 한다.

### Task 2: 저장본 조회·저장과 동시 요청 묶기 (`PostingImports`)

**Files:**
- Modify: `backend/src/main/resources/db/migration/V1__initial_schema.sql`, `docs/planning/posting-reference-proposal.dbml` (Global Constraints의 스키마)
- Create: `backend/src/main/java/com/janovel/domain/application/app/PostingCache.java` (JdbcClient)
- Create: `backend/src/main/java/com/janovel/domain/application/app/PostingImports.java`
- Test:
  - `backend/src/test/java/com/janovel/domain/application/app/PostingNextCheckTests.java` (단위)
  - `backend/src/test/java/com/janovel/domain/application/integration/PostingImportsTests.java` (Testcontainers, `PostingImportService`는 Mockito mock)

**Interfaces:**
- Consumes: Task 1의 `PostingKeys`, `InputCheck`, `Extraction`, `PostingModelClient.model()`
- Produces:
  - `PostingCache`
    - `Optional<Cached> find(String key)`
    - `void save(String key, String url, ImportedPosting payload, String inputHash, String extractorVersion, Instant checkedAt, Instant refreshAfter)`: upsert
    - `void touch(String key, Instant checkedAt, Instant refreshAfter)`
    - `record Cached(ImportedPosting payload, String inputHash, String extractorVersion, Instant refreshAfter)`
  - `PostingImports`
    - `record Result(ImportedPosting posting, boolean reused)`
    - `Result importLink(String url, boolean refresh)`
    - `static Instant nextCheck(ImportedPosting posting, Instant checkedAt)`
    - 생성자: `(PostingImportService, PostingCache, PostingModelClient, Clock)`. Spring 빈은 `Clock.systemUTC()`를 쓴다.
  - 동시 요청: `ConcurrentHashMap<String, CompletableFuture<Result>>`로 키별 진행 중 추출을 공유한다. 끝나면 성공이든 실패든 맵에서 지운다.
  - 흐름
    1. `refresh`가 아니고 저장본이 있으며 버전이 같고 `now < refreshAfter`면, 원문을 읽지 않고 `Result(payload, true)`를 돌려준다.
    2. 그 밖에는 `importPosting(url, check)`를 부른다. `check`는 `refresh`가 아니고 저장본의 버전과 해시가 같을 때만 저장본을 돌려준다.
    3. `reused`면 `touch`, 아니면 `save`를 한다.

- [ ] **Step 1: 실패하는 테스트를 쓴다**
  - `PostingNextCheckTests`
    - `마감이 24시간 밖이면 6시간 뒤 다시 확인한다`
    - `마감이 24시간 안이면 1시간 뒤 다시 확인한다`: 상위 마감, 모집 직무 하나만 가까운 경우, 시각 없이 날짜만 있는 경우(그날 23:59 KST), 이미 지난 마감
    - `마감이 없으면 6시간 뒤 다시 확인한다`
  - `PostingImportsTests`
    - `같은 공고를 두 번 가져오면 두 번째는 원문을 읽지 않고 저장본을 돌려준다`: service 호출 1회, 두 번째 `reused == true`
    - `추적 값만 다른 주소는 같은 저장본을 쓴다`
    - `다시 확인할 때가 지나면 원문을 읽고 입력이 같으면 모델 없이 저장본을 쓴다`: SQL로 `refresh_after`를 과거로 바꾼다. check가 저장본을 돌려주는 경로이며 `reused == true`, `refresh_after`가 미래로 바뀐다.
    - `입력이 바뀌면 새 결과로 바꾼다`
    - `추출기 버전이 바뀌면 다시 추출한다`
    - `다시 가져오기는 저장본을 건너뛰고 새 결과로 바꾼다`: check가 저장본을 돌려주지 않는다(`Optional.empty()`).
    - `추출에 실패하면 저장하지 않고 다음 요청은 다시 추출한다`: 기존 행의 `refresh_after`가 그대로다.
    - `같은 공고를 동시에 가져와도 추출은 한 번이다`: `CountDownLatch`로 service 응답을 붙잡아 두고 두 스레드가 호출한다. service 호출 1회, 두 결과가 같다.
    - `진행 중인 추출이 있으면 다시 가져오기도 그 결과를 함께 받는다`: 결과의 `reused == false`
- [ ] **Step 2: 실패를 확인한다.** `./gradlew test --tests '*PostingNextCheckTests' --tests '*PostingImportsTests'`가 FAIL해야 한다.
- [ ] **Step 3: 구현한다.** 스키마, DBML, `PostingCache`, `PostingImports`를 만든다.
- [ ] **Step 4: 통과를 확인한다.** `./gradlew test`가 전체 PASS여야 한다. 스키마 테스트(`InitialSchemaTests`, `AdditionalEntityMappingsTests`)가 지운 칸을 참조하면 함께 고친다.

### Task 3: API와 화면

**Files:**
- Modify: `backend/src/main/java/com/janovel/domain/application/dto/PostingImportRequest.java`
  - `Boolean refresh`를 더한다. `@Schema` 설명은 "저장본을 건너뛰고 새로 추출. 생략하면 false".
- Modify: `backend/src/main/java/com/janovel/domain/application/api/PostingImportController.java`
  - `PostingImports.importLink`를 부르고 `X-Posting-Reused` 헤더를 단다.
  - `@ApiResponse`에 헤더 설명을 더한다.
  - 태그 설명의 "인증 없이 호출할 수 있으며"는 지금 사실과 다르므로 고친다(로그인 필요).
- Modify: `backend/src/test/java/com/janovel/domain/application/api/PostingImportControllerTests.java`
  - standalone 구성에서 `PostingImports`를 `PostingCache` mock(`find`는 empty)과 함께 만든다.
- Modify: `frontend/src/pages/Posting.jsx`
  - `loadPosting`의 링크 요청 본문을 `{url, refresh}`로 바꾼다.
  - 응답 헤더 `X-Posting-Reused === 'true'`이면 상태 `reusedPosting`을 켠다.
  - 확인 화면 맨 위 알림 자리에 `이전에 가져온 공고예요` 문구와 **다시 가져오기** 버튼을 한 줄로 둔다. 버튼은 같은 URL로 `refresh: true` 요청을 보낸다.
  - 새 요청을 시작하거나 직접 입력하면 상태를 끈다.
- Modify: `frontend/src/workspace.css`(필요한 최소한)

**Interfaces:**
- Consumes: Task 2의 `PostingImports.Result`
- Produces: `POST /api/postings/import {url, refresh?}` → 200 `ImportedPosting`, 헤더 `X-Posting-Reused`

- [ ] **Step 1: 실패하는 테스트를 쓴다.** `PostingImportControllerTests`
  - `저장본을 돌려주면 X-Posting-Reused가 true다`
  - `refresh를 보내면 다시 가져오기로 처리한다`: 모델 mock 호출 2회
  - `refresh를 생략하면 false로 본다`
- [ ] **Step 2: 실패를 확인한다.** `./gradlew test --tests '*PostingImportControllerTests'`가 FAIL해야 한다.
- [ ] **Step 3: 구현한다.** 백엔드를 고친 뒤 프론트를 고친다. 화면에는 Codex가 막 바꾼 문항 편집 구조가 있으니, 그 구조를 건드리지 않고 알림 자리만 고친다.
- [ ] **Step 4: 통과를 확인한다.** `./gradlew test`와 `npm --prefix frontend test && npm --prefix frontend run build`가 PASS여야 한다.

### Task 4: 문서와 브라우저 확인

**Files:**
- Modify (현재 상태 문서)
  - `docs/planning/01-product-plan.md` 현재 구현과 `docs/planning/index.html`: 링크 공고 재사용을 한 문장 더하고 판 번호를 올린다.
  - `backend/README.md` "공고 링크 가져오기" 절: 재사용 기간, 다시 가져오기, 헤더, 추출기 버전
  - `frontend/README.md`
- Modify: `docs/DECISION_LOG.md`. 최신 항목 `링크 공고 추출 결과를 저장해 재사용`
  - 배경: 테이블만 만들고 매번 다시 추출했다.
  - 대안: 매번 원문만 다시 읽는 방식은 바로 뜨지 않아 고르지 않았다.
  - 변경 내용, 결과와 제약: 6시간 동안 옛 내용이 보일 수 있다. 단일 인스턴스에서만 동시 요청을 묶는다. 쓰지 않던 직무 테이블을 지웠다.
- Create: `_workspace/experience-selection-demo/check-posting-reuse.mjs`(Git 제외)

- [ ] **Step 1: 문서를 고친다.** 커밋 전에 `posting_positions`, `posting_position_id`, `canonical_url`, `common_payload`, `인증 없이 호출`, `매번` 키워드로 `docs/`, README, `AGENTS.md`, 백엔드 소스를 검색해 남은 곳을 고치고, 보고에 키워드를 적는다.
- [ ] **Step 2: 개발 DB를 초기화한다.** 사용자 동의를 확인한 뒤 백엔드를 끄고 `docker compose down -v`를 한 다음 `bootRun`(local)으로 다시 켠다.
- [ ] **Step 3: 브라우저로 확인한다.**
  - 실제 모델을 부르지 않도록 `postings` 행을 SQL로 넣어 저장본을 만든다. URL은 `https://careers.example.com/jobs/888`이고 `refresh_after`는 미래다.
  - 개발 계정으로 로그인해 그 URL을 가져오면 즉시 확인 화면과 `이전에 가져온 공고예요`·**다시 가져오기**가 보인다. 응답 헤더가 `true`다.
  - **다시 가져오기**를 누르면 `refresh: true` 요청이 나간다. 이 요청은 Playwright에서 가로채 `X-Posting-Reused: false`인 응답으로 대신하고, 문구가 사라지는지 본다.
  - 데스크톱·모바일 스크린샷을 남긴다.
- [ ] **Step 4: 전체 검증을 한다.** `cd backend && ./gradlew test`, `npm --prefix frontend test`, `npm --prefix frontend run build`
