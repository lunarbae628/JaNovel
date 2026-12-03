# 공고 문항 자동 채움 3명 확인 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 처음 등록한 한 사람의 문항을 그대로 채우던 공고 문항 자동 채움을, 서로 다른 계정 3명이 같은 세트를 넣었을 때만 채우는 방식으로 바꾼다. **제보하기**로 정정하면 입력칸을 바꾸고 표와 다름 표시를 남긴다.

**Architecture:**
- 계정별 표와 다름 표시를 행으로 저장한다.
- 조회할 때 순수 Java 클래스 `QuestionConsensus`가 표를 모아 확인된 세트를 고른다.
- `local` 프로필 제한을 없애고 로그인 사용자 ID로 표를 구분한다.
- 프론트는 확인 인원 표시, `실제 문항과 다를 수 있어요`와 **제보하기** 창, 제보 뒤 입력칸 교체를 맡는다.

**Tech Stack:** Spring Boot 4.2, JdbcClient, PostgreSQL(Testcontainers), React·Vite, `node:test`

**Spec:** `docs/planning/09-posting-reuse-and-ai-insights.md`의 "이전 사용자가 입력한 공고 문항 자동 채움"

## Global Constraints

- **확인 기준**
  - 서로 다른 계정 3명이 같은 세트에 표를 내야 채운다.
  - 서로 다른 계정 3명이 다름을 표시한 세트는 채우지 않는다.
  - 계정당 공고·직무마다 한 표다.
- **같은 세트의 기준**
  - 문항 수·순서·문구가 같고 글자 수 제한이 같아야 한다.
  - 표의 제한이 `null`인 문항은 문구가 같은 세트의 표로 센다. 제한이 있는 표는 그 문항 제한이 `null`인 세트의 표로 세지 않는다.
- **문구 정규화(비교에만 쓰고 보여 줄 때는 원문)**
  1. NFC
  2. 따옴표 `“ ” ‘ ’ ＂ ＇`를 `"`·`'`로
  3. 가운뎃점 `· ㆍ ‧ •`를 공백으로
  4. 연속 공백을 하나로, 앞뒤 공백 제거
  5. 끝의 `.`·`。` 제거
- **둘 이상 확인될 때 고르는 순서:** 표 수가 많은 쪽 → 제한이 `null`이 아닌 문항 수가 많은 쪽 → 가장 최근 표의 시각이 늦은 쪽.
- **표 저장**
  - 공통 자소서에서 복사한 문항(`personalTemplate`)은 표로 보내지 않는다.
  - 공고 본문에서 추출한 문항이 있으면 자동 채움을 하지 않는다. 이는 기존 프론트 조건 `hasImportedQuestions`로 유지한다.
- **화면 문구:** `실제 문항과 다를 수 있어요`, `제보하기`, `제보를 보냈어요. 입력칸을 고친 문항으로 바꿨어요.`, `제보를 보내지 못했어요. 다시 시도해 주세요.`
- **스키마:** 배포 전이므로 V1을 직접 고치고 `docs/planning/posting-reference-proposal.dbml`도 맞춘다. 개발 DB 초기화는 사용자 동의 뒤에 한다.
- **테스트와 커밋**
  - 백엔드 테스트에는 한국어 `@DisplayName`을 붙인다.
  - 커밋 메시지는 `<type>: <한국어 요약>`이고 Co-Authored-By 줄은 넣지 않는다. 커밋은 사용자가 요청할 때만 한다.

## Review Focus

1. **같은 계정이 반복 등록할 때.** 한 사람이 같은 공고를 세 번 등록해도 한 표여야 한다.
   - Task 2: `같은 계정이 여러 번 저장해도 한 표로 센다`
2. **확인된 세트가 바뀔 때.** 회사가 문항을 바꿔 새 세트가 3표가 되고 옛 세트 표가 옮겨 가면 새 세트로 바뀌어야 한다.
   - Task 1: `표가 옮겨 가면 확인된 세트가 바뀐다`
3. **글자 수 제한을 비워 둔 표.** 비워 둔 표가 700자 세트를 확인시키는 것은 맞지만, 700자 표가 제한 미확인 세트를 확인시키면 안 된다.
   - Task 1: `제한을 비운 표는 제한이 있는 세트로 센다`
4. **제보를 연속으로 할 때.** 같은 계정이 같은 세트에 여러 번 다름을 표시해도 1건이다.
   - Task 2: `같은 계정의 다름 표시는 한 번만 센다`
5. **제보 뒤 바로 등록할 때.** 입력칸이 고친 문항으로 바뀐 뒤 등록하면 고친 세트에 표가 한 번만 들어가야 하고, 공유 문항 조회가 다시 덮어쓰면 안 된다.
   - Task 3: `제보 뒤에는 고친 문항을 직접 입력한 문항으로 다룬다`

---

### Task 1: 확인된 세트 고르기 (`QuestionConsensus`)

**Files:**
- Create: `backend/src/main/java/com/janovel/domain/application/app/QuestionConsensus.java`
- Test: `backend/src/test/java/com/janovel/domain/application/app/QuestionConsensusTests.java`(DB 없는 단위 테스트)

**Interfaces:**
- Produces:
  - `record Vote(long userId, List<Question> questions, Instant updatedAt)`
  - `record Confirmed(String setId, List<Question> questions)`
  - `static String normalizePrompt(String prompt)`
  - `static String setId(List<Question> questions)`: 정규화한 문구와 제한을 정해진 순서의 JSON으로 만든 SHA-256 소문자 hex 64자
  - `static Optional<Confirmed> choose(List<Vote> votes, Map<String, Integer> objectionsBySetId)`: 보여 줄 문구는 그 세트를 지지한 가장 최근 표의 원문이고, 제한은 세트의 값이다.
  - `Question`은 기존 `SharedPostingQuestions`가 쓰는 레코드(`prompt`, `limit`)를 그대로 쓴다.

- [ ] **Step 1: 실패하는 테스트를 쓴다**
  - `서로 다른 계정 3명이 같은 세트를 넣어야 확인된다`
    - 표 2개면 empty, 3개면 present
  - `공백·따옴표·끝 마침표·가운뎃점 차이는 같은 세트로 본다`
    - `"지원 동기·포부를 쓰세요."`, `"지원  동기 ㆍ 포부를 쓰세요"`, `"지원 동기 포부를 쓰세요"`가 같은 `setId`
    - `"지원동기"`와 `"지원 동기"`는 다른 `setId`
  - `문항 순서나 제한이 다르면 다른 세트다`
  - `제한을 비운 표는 제한이 있는 세트로 센다`
    - 700 표 2개와 null 표 1개면 700 세트가 3표로 확인되고 제한은 700
    - null 표 2개와 700 표 1개면 empty
  - `다름 표시가 3건인 세트는 고르지 않는다`
    - objections가 `{setId: 3}`이면 empty이고, 2이면 확인된다
  - `표가 옮겨 가면 확인된 세트가 바뀐다`
    - A 세트 3표, B 세트 4표면 B
  - `표 수가 같으면 제한이 더 많이 확인된 세트, 그다음 최근 표가 있는 세트를 고른다`
- [ ] **Step 2: 실패를 확인한다.** `cd backend && ./gradlew test --tests '*QuestionConsensusTests'`를 돌려 컴파일 실패를 본다.
- [ ] **Step 3: 구현한다.** 후보는 표마다의 `(정규화 문구 목록, 제한 목록)`이다. 후보마다 지지 표는 문구가 같고, 문항마다 표의 제한이 `null`이거나 후보 제한과 같은 표다.
- [ ] **Step 4: 통과를 확인한다.** Step 2와 같은 명령으로 PASS를 본다.

### Task 2: 표·다름 표시 저장과 API

**Files:**
- Modify: `backend/src/main/resources/db/migration/V1__initial_schema.sql`
  - `shared_posting_question_sets`와 `shared_posting_question_reports`를 지우고 아래 두 테이블을 만든다.
  - `shared_posting_question_votes`
    - `posting_key char(64)`, `posting_url text`, `role_key text`, `user_id bigint` → `users ON DELETE CASCADE`
    - `questions jsonb`, `updated_at timestamptz DEFAULT now()`
    - `PRIMARY KEY (posting_key, role_key, user_id)`
  - `shared_posting_question_objections`
    - `posting_key`, `role_key`, `user_id` → `users ON DELETE CASCADE`
    - `set_id char(64)`, `created_at`
    - `PRIMARY KEY (posting_key, role_key, set_id, user_id)`
- Modify: `docs/planning/posting-reference-proposal.dbml`
- Modify: `backend/src/main/java/com/janovel/domain/application/app/SharedPostingQuestions.java`
  - URL·직무 정규화는 유지한다.
  - `find`, `vote`, `report`로 바꾸고 `saveFirst`를 지운다.
- Modify: `backend/src/main/java/com/janovel/domain/application/api/SharedPostingQuestionsController.java`
  - `@Profile("local")`을 지운다.
  - `@LoginUser long userId`를 받는다.
  - 태그 설명을 3명 확인 방식으로 고친다.
- Modify: `PostingErrorCode`에서 쓰지 않게 된 `POSTING_QUESTIONS_NOT_FOUND`를 지운다.
- Test: `SharedPostingQuestionsTests.java`, `SharedPostingQuestionsControllerTests.java`를 새 규칙으로 다시 쓴다.

**Interfaces:**
- Consumes: Task 1의 `QuestionConsensus`, 인증의 `@LoginUser`, `TestUsers`
- Produces:
  - 서비스
    - `Optional<Confirmed> find(String url, String role)`
    - `void vote(long userId, String url, String role, List<Question> questions)`: `ON CONFLICT (posting_key, role_key, user_id) DO UPDATE`
    - `void report(long userId, String url, String role, String shownSetId, List<Question> corrected)`: 한 트랜잭션에서 vote와 `INSERT ... ON CONFLICT DO NOTHING`을 함께 한다.
  - API
    - `POST /api/postings/shared-questions/lookup {url, role}` → `200 {id, questions}` 또는 `204`
    - `POST /api/postings/shared-questions {url, role, questions}` → `204`
    - `POST /api/postings/shared-questions/reports {url, role, setId, questions}` → `204`
  - 검증: `setId`는 `^[0-9a-f]{64}$`이고 `questions`는 1~30개다. 기존 `QuestionInput` 제약은 그대로 둔다.

- [ ] **Step 1: 실패하는 테스트를 쓴다.** `SharedPostingQuestionsControllerTests`(MockMvc, 사용자마다 `TestUsers.bearer()`)
  - `2명까지는 다른 사용자에게 채워 주지 않는다`
    - 2명 등록 뒤 lookup이 204
  - `서로 다른 3명이 같은 문항을 넣으면 채워 준다`
    - 200, `$.id`가 64자, `$.questions` 길이 일치
  - `같은 계정이 여러 번 저장해도 한 표로 센다`
    - 1명이 3번 + 1명이면 204
  - `같은 계정의 다름 표시는 한 번만 센다`
    - 같은 사용자가 제보 3번 + 다른 사용자 1번이면 아직 200
  - `다른 계정 3명이 다름을 표시하면 채우지 않고 고친 세트로 표가 옮겨 간다`
    - 4명 확인 세트에 3명이 제보하면, 고친 세트가 3표라 고친 세트로 200
  - `로그인하지 않으면 401이다`
  - `기본 프로필에서도 켜져 있다`
    - 기본 프로필 테스트에서 lookup이 404가 아닌 204
  - `잘못된 setId는 400이다`
- [ ] **Step 2: 실패를 확인한다.** `./gradlew test --tests '*SharedPostingQuestions*'`가 FAIL해야 한다.
- [ ] **Step 3: 구현한다.** V1, DBML, 서비스, 컨트롤러, 오류 코드를 고친다. Swagger 설명을 새 응답에 맞춘다.
- [ ] **Step 4: 통과를 확인한다.** `./gradlew test` 전체가 PASS여야 한다.

### Task 3: 프론트 자동 채움·제보 화면

**Files:**
- Modify: `frontend/src/posting-questions.js`
  - `questionPublication`이 `lookup.version`이나 `lookup.available === false`일 때 `''`를 내던 조건을 지운다. 자동으로 채운 세트를 그대로 등록해도 표가 된다.
  - 템플릿 문항, 다른 공고, 범위 초과 조건은 유지한다.
- Modify: `frontend/src/pages/Posting.jsx`
  - `SharedQuestionReport`를 새 화면으로 바꾼다.
    - 문구 `실제 문항과 다를 수 있어요`와 **제보하기** 버튼
    - `Modal` 안에서 문항 문구·글자 수 편집, 문항 추가·삭제, 취소·보내기
  - 보내기가 성공하면 다음을 한 번에 한다.
    - `setManualQuestionKey(questionKey)`
    - 입력칸을 고친 문항으로 교체
    - 알림 표시
  - lookup 응답 필드를 `{id, questions}`로 바꾼다.
  - 등록 시 표를 보내는 경로(`sendSharedQuestions('', …)`)는 유지한다.
- Modify: `frontend/test/posting-questions.test.js`

**Interfaces:**
- Consumes: Task 2의 세 API
- Produces: `questionPublication(scope, enteredScope, lookup, questions) -> '' | 'shareable' | 'different-posting' | 'out-of-range'`. 호출 형태는 같다.

- [ ] **Step 1: 실패하는 테스트를 쓴다.** `posting-questions.test.js`
  - `자동으로 채운 문항을 그대로 등록해도 표로 보낸다`
    - lookup에 version이 있어도 `'shareable'`
  - `공유 문항 조회에 실패해도 입력한 문항은 표로 보낸다`
  - `제보 뒤에는 고친 문항을 직접 입력한 문항으로 다룬다`
    - enteredScope가 현재 scope면 `'shareable'`이고, 고친 문항이 다른 공고에 쓰이지 않는다
  - 기존 `공고나 직무가 바뀌면…`, `공유 입력 한도를 넘으면…` 테스트는 그대로 통과해야 한다.
- [ ] **Step 2: 실패를 확인한다.** `cd frontend && node --test test/posting-questions.test.js`가 FAIL해야 한다.
- [ ] **Step 3: 구현한다.** `posting-questions.js`와 `Posting.jsx`를 고친다. 쓰지 않게 된 `includeCorrections` 체크박스와 `/{id}/reports` 호출은 지운다.
- [ ] **Step 4: 통과를 확인한다.** `npm --prefix frontend test && npm --prefix frontend run build`가 PASS여야 한다.

### Task 4: 문서와 브라우저 확인

**Files:**
- Modify: 자동 채움이 `local` 전용이라고 적은 문서를 고친다.
  - `docs/planning/01-product-plan.md` 현재 구현, `docs/planning/index.html`
  - `docs/planning/09-posting-reuse-and-ai-insights.md`의 "등록과 제보 저장은 `local` 프로필에서만" 문장
  - `docs/planning/10-authentication-plan.md` 현재 상태
  - `frontend/README.md` 문항 자동 채움 문단
  - `backend/README.md` "자소서 문항 자동 채움 미리보기" 절
- Modify: `docs/DECISION_LOG.md`. 최신 항목 `공고 문항 자동 채움을 3명 확인 방식으로 변경`을 넣는다.
  - 배경: 처음 입력한 사람이 모두에게 보이는 문항을 정했고, 제보는 쌓이기만 했다.
  - 대안: 1명 입력을 표시와 함께 보여 주는 방식은 악용이 남아 고르지 않았다.
  - 변경과 결과·제약: 사용자가 적으면 채워지지 않는다. 계정 3개로 숨길 수 있다.

- [ ] **Step 1: 문서를 고친다.** 커밋 전에 `local` 프로필, `최초 저장`, `saveFirst`, `처음 입력`, `shared_posting_question_sets`, `제보는 공통 문항을 바꾸지 않는다`로 `docs/`, README, `AGENTS.md`를 검색해 남은 곳을 고치고, 보고에 키워드를 적는다.
- [ ] **Step 2: 개발 DB 초기화 동의를 받는다.** 지원 건, 작성 이력, 공통 자소서, 공유 문항이 지워진다고 알린다.
- [ ] **Step 3: 브라우저로 확인한다.**
  1. 임시 또는 초기화한 DB에 같은 공고·직무의 표 3개를 SQL로 넣는다. 사용자 3명도 SQL로 만든다.
  2. 개발 계정으로 로그인해 그 공고를 가져오면 문항이 채워지고 `실제 문항과 다를 수 있어요`가 보인다.
  3. **제보하기**로 문항을 고쳐 보내면 입력칸이 바뀐다.
  4. DB에 다름 1건과 고친 세트의 표 1건이 생긴다.
  5. 스크립트는 `_workspace/`에 둔다.
- [ ] **Step 4: 전체 검증을 한다.** `cd backend && ./gradlew test`, `npm --prefix frontend test`, `npm --prefix frontend run build`
