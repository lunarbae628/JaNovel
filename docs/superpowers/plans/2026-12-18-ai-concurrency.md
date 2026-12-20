# AI 동시 처리 확대 Implementation Plan

> 2026-12-18 최초 구현 계획의 기록이다. 2026-12-21에 바꾼 마감 피크 검증 조건은 [요청 제한과 동시 처리](../../planning/13-request-limits.md#검증)를 따른다.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI 채팅의 서비스 전체 동시 처리 자리를 4에서 16으로 늘리고, 자리가 없거나 OpenAI가 429를 주면 최대 15초 기다린 뒤 "지금 사용자가 많아요"로 실패시킨다.

**Architecture:** 공유 DB 자리(`OperationLeases`)를 한 번의 쿼리로 빈 자리를 찾게 바꾸고, `model:chat` 자리 수와 대기 시간을 설정값으로 묶은 `AiSlots`를 문항 대화(`ChatSender`)와 면접 키워드 추출(`AnswerFlowExtractor`)이 같이 쓴다. 서버별 `Semaphore(4)`는 없앤다. 새 오류 코드 `AI_BUSY`(503)로 자리 대기 초과와 OpenAI 429를 구분한다.

**Tech Stack:** Java 21, Spring Boot, JdbcClient, PostgreSQL(Testcontainers), JUnit 5 + MockMvc, 프론트 Node `node:test`

**Spec:** `docs/superpowers/specs/2026-12-18-ai-concurrency-design.md`

## Global Constraints

- 자리 기본값 16, 대기 기본값 15초. 설정 키는 `janovel.ai.concurrency.slots`, `janovel.ai.concurrency.wait`(Duration).
- 실패 문구는 정확히 "지금 사용자가 많아요. 잠시 후 다시 시도해 주세요." HTTP 503, 코드 `AI_BUSY`.
- 공고 추출 자리(`model:posting`)와 그 대기 방식은 바꾸지 않는다.
- 실패한 요청은 하루 횟수를 차감하지 않는다(기존 `quota.release` 경로 유지).
- 시간 제한: 문항 대화의 같은 요청 자리 57초 → 75초, 브라우저 문항 대화 65초 → 80초, 브라우저 면접 키워드 추출 35초 → 50초. Nginx 90초와 자리 만료 90초는 그대로다.
- 백엔드 JUnit 테스트에는 한국어 `@DisplayName`을 단다. 프론트 테스트 이름에 의도를 드러낸다.
- 커밋 메시지는 `<type>: <한국어 요약>`이고 Co-Authored-By 줄을 넣지 않는다.
- 검증: `backend/`에서 `./gradlew test`, `npm --prefix frontend test`, `npm --prefix frontend run build`.
- 작업 브랜치는 main에서 만든 `feat/ai-concurrency`다.

## Review Focus

1. 동시에 같은 빈 자리를 고른 두 요청 — 하나만 잡고 다른 하나는 다음 확인에서 다른 자리를 잡아야 한다. (Task 1 `concurrentAcquiresNeverShareSlot`)
2. 자리 대기 중 앞 요청이 끝나 자리가 나는 경우 — 대기 시간 안이면 실패 없이 처리돼야 한다. (Task 2 `waitsForFreedSlot`)
3. 자리를 못 잡아 `AI_BUSY`가 난 요청 — 하루 횟수가 그대로여야 하고 같은 `clientId`로 다시 보내면 정상 처리돼야 한다. (Task 2 `busyKeepsQuota`)
4. OpenAI 429 — "연결할 수 없어요"가 아니라 `AI_BUSY`여야 하고 횟수를 돌려줘야 한다. (Task 3)
5. 1분에 100건이 고르게 들어오는 마감 피크 — 실패 0건이어야 하고, 동시에 모델을 부르는 수가 16을 넘지 않아야 한다. (Task 5)

---

### Task 1: `OperationLeases`가 한 번의 쿼리로 빈 자리를 고른다

**Files:**
- Modify: `backend/src/main/java/com/janovel/global/jobs/OperationLeases.java`
- Create: `backend/src/test/java/com/janovel/global/jobs/OperationLeasesTests.java`

**Interfaces:**
- Produces: 시그니처는 그대로 `Lease acquire(String key, int slots, Duration wait, ErrorCode busy)`. 기존 호출부(공고 추출, 문항 대화 요청 자리)는 수정하지 않는다.

- [ ] **Step 1: 실패하는 테스트를 쓴다** (`@SpringBootTest` + `@Import(TestcontainersConfiguration.class)`, `OperationLeases`를 주입)
  - `fillsEachSlotOnceThenRejects`: `@DisplayName("자리 수만큼 서로 다른 자리를 주고 그다음은 바로 거절한다")` — 키 `"test:a"`, 자리 3, 대기 0으로 세 번 잡으면 성공, 네 번째는 `CustomException`(전달한 오류 코드). 하나를 `close()` 하면 다시 하나를 잡을 수 있다.
  - `waitsUntilReleased`: `@DisplayName("대기 시간 안에 자리가 비면 기다렸다가 잡는다")` — 자리 1을 잡은 뒤 다른 스레드에서 300ms 뒤 `close()`, 대기 2초로 잡으면 성공하고 걸린 시간이 2초 미만이다.
  - `concurrentAcquiresNeverShareSlot`: `@DisplayName("동시에 잡아도 한 자리를 두 요청이 나눠 갖지 않는다")` — 자리 8, 대기 3초로 스레드 16개가 동시에 잡고 200ms 보유 후 놓는다. 같은 시점에 보유 중인 수의 최댓값(AtomicInteger로 집계)이 8 이하이고 16개 모두 성공한다.
  - `reusesExpiredLease`: `@DisplayName("만료 시각이 지난 자리는 다시 쓴다")` — `operation_leases`에 해당 자리 키를 `expires_at = now() - interval '1 second'`로 직접 넣은 뒤 대기 0으로 잡으면 성공한다. 자리 키는 `encode(sha256(convert_to('0:test:c','UTF8')),'hex')`.
- [ ] **Step 2: 지금 구현으로 기준 확인** — 동작을 유지하는 변경이므로 `./gradlew test --tests '*OperationLeasesTests'`가 바꾸기 전에도 네 테스트 모두 PASS여야 한다. 실패하면 테스트를 고치지 말고 원인을 보고한다.
- [ ] **Step 3: 구현** — 루프마다 자리별 INSERT를 반복하지 않고 아래 한 쿼리로 비었거나 만료된 자리 하나를 잡는다. 0행이면 다음 확인까지 250ms(±50ms 무작위)를 쉰다. 놓을 때는 반환된 `lease_key`와 `holder`로 지운다.

```sql
INSERT INTO operation_leases (lease_key, holder, expires_at)
SELECT k, :holder, now() + interval '90 seconds'
FROM (SELECT encode(sha256(convert_to(s || ':' || :key, 'UTF8')), 'hex') AS k
      FROM generate_series(0, :slots - 1) AS s) AS c
WHERE NOT EXISTS (SELECT 1 FROM operation_leases l WHERE l.lease_key = c.k AND l.expires_at > now())
ORDER BY random() LIMIT 1
ON CONFLICT (lease_key) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at
WHERE operation_leases.expires_at <= now()
RETURNING lease_key
```

  동시에 같은 자리를 고른 요청은 충돌 처리에서 0행이 되므로 쉬지 않고 한 번 더 확인한 뒤 쉰다.
- [ ] **Step 4: 통과 확인** — `./gradlew test --tests '*OperationLeasesTests' --tests '*Posting*' --tests '*ChatSendTests'` PASS.
- [ ] **Step 5: 커밋** — `git commit -m "fix: 공유 실행 자리를 한 번의 쿼리로 고르고 대기 간격 조정"`

### Task 2: `AiSlots`와 `AI_BUSY`로 문항 대화·키워드 추출이 16자리를 기다려 쓴다

**Files:**
- Create: `backend/src/main/java/com/janovel/domain/chat/app/AiSlots.java`
- Modify: `backend/src/main/java/com/janovel/domain/chat/exception/ChatErrorCode.java`
- Modify: `backend/src/main/java/com/janovel/domain/chat/app/ChatSender.java`
- Modify: `backend/src/main/java/com/janovel/domain/interview/app/AnswerFlowExtractor.java`
- Modify: `backend/src/main/java/com/janovel/domain/chat/client/OpenAiChatModel.java` (`Semaphore` 제거)
- Modify: `backend/src/main/resources/application.yaml`
- Modify: `backend/src/main/java/com/janovel/domain/chat/api/ChatSendController.java`, 면접 키워드 추출 컨트롤러의 `@ApiResponse(503)` 설명
- Test: `backend/src/test/java/com/janovel/domain/chat/api/ChatSendTests.java`

**Interfaces:**
- Consumes: Task 1의 `OperationLeases.acquire`.
- Produces:
  - `ChatErrorCode.AI_BUSY(HttpStatus.SERVICE_UNAVAILABLE, "지금 사용자가 많아요. 잠시 후 다시 시도해 주세요.")`
  - `@Component AiSlots` — 생성자에서 `@Value("${janovel.ai.concurrency.slots:16}") int slots`, `@Value("${janovel.ai.concurrency.wait:PT15S}") Duration wait`를 받는다. 메서드 `OperationLeases.Lease acquire()`는 `leases.acquire("model:chat", slots, wait, ChatErrorCode.AI_BUSY)`를 돌려준다.
  - `application.yaml`에 `janovel.ai.concurrency.slots: 16`, `janovel.ai.concurrency.wait: 15s`.

- [ ] **Step 1: 실패하는 테스트를 쓴다** (`ChatSendTests`, 기존 `@MockitoBean ChatModel` 사용. 이 클래스에 `@TestPropertySource(properties = "janovel.ai.concurrency.wait=PT1S")`를 단다)
  - `busyKeepsQuota`: `@DisplayName("AI 자리가 모두 차 있으면 1초 기다린 뒤 503 AI_BUSY를 주고 하루 횟수를 쓰지 않는다")` — 테스트에서 `AiSlots.acquire()`를 16번 잡아 둔 채 문항 대화를 보내면 503, `$.code == "AI_BUSY"`, `$.message`가 위 문구, 모델은 호출되지 않는다. 자리를 모두 놓고 같은 `clientId`로 다시 보내면 200이고 그날 문항 대화 사용량이 1이다.
  - `waitsForFreedSlot`: `@DisplayName("대기 중에 자리가 비면 실패 없이 답한다")` — 16자리를 잡고 300ms 뒤 하나를 놓는 스레드를 띄운 뒤 보내면 200.
  - `answerFlowSharesSlots`(`AnswerFlowTests`에 추가, 같은 대기 설정): `@DisplayName("면접 키워드 추출도 같은 AI 자리를 쓰고 자리가 없으면 AI_BUSY를 준다")` — 16자리를 잡은 채 추출하면 503 `AI_BUSY`.
- [ ] **Step 2: 실패 확인** — `./gradlew test --tests '*ChatSendTests' --tests '*AnswerFlowTests'` FAIL (`AI_BUSY` 없음).
- [ ] **Step 3: 구현** — `ChatSender.generate`와 `AnswerFlowExtractor.suggest`의 `leases.acquire("model:chat", 4, Duration.ZERO, ...)`를 `aiSlots.acquire()`로 바꾼다. `OpenAiChatModel`의 `activeRequests` 세마포어와 그 `tryAcquire`·`release`를 지운다(키가 없을 때의 503은 유지). 컨트롤러의 503 설명에 `AI_BUSY`를 더한다.
- [ ] **Step 4: 통과 확인** — `./gradlew test` 전체 PASS.
- [ ] **Step 5: 커밋** — `git commit -m "feat: AI 동시 처리 자리를 16으로 늘리고 자리가 없으면 15초 대기"`

### Task 3: OpenAI 429를 `AI_BUSY`로 돌려준다

**Files:**
- Modify: `backend/src/main/java/com/janovel/domain/chat/client/OpenAiChatModel.java` (`requestModel`의 상태 코드 분기)
- Modify: `backend/src/main/java/com/janovel/domain/interview/app/AnswerFlowExtractor.java` (`extract`의 상태 코드 분기)
- Test: `backend/src/test/java/com/janovel/domain/chat/client/OpenAiChatModelTests.java`, `backend/src/test/java/com/janovel/domain/interview/api/AnswerFlowTests.java`

**Interfaces:**
- Consumes: Task 2의 `ChatErrorCode.AI_BUSY`.

- [ ] **Step 1: 실패하는 테스트를 쓴다**
  - `OpenAiChatModelTests.reportsBusy`: `@DisplayName("OpenAI가 429로 거절하면 AI_BUSY를 돌려준다")` — `assertError(startModel(429, "{}"), ChatErrorCode.AI_BUSY)`.
  - `AnswerFlowTests.reportsBusyFromModel`: `@DisplayName("키워드 추출에서 OpenAI가 429를 주면 503 AI_BUSY이고 면접 준비를 바꾸지 않는다")` — 테스트 서버의 응답 상태를 바꿀 수 있게 정적 필드(`responseStatus`, 기본 200)를 더하고 429로 둔 뒤 추출하면 503 `AI_BUSY`. 테스트 끝에 200으로 되돌린다.
- [ ] **Step 2: 실패 확인** — 두 테스트 FAIL (`WRITING_CHAT_UNAVAILABLE`).
- [ ] **Step 3: 구현** — 두 분기에 `case 429 -> throw new CustomException(ChatErrorCode.AI_BUSY);`를 더한다.
- [ ] **Step 4: 통과 확인** — `./gradlew test --tests '*OpenAiChatModelTests' --tests '*AnswerFlowTests' --tests '*ChatSendTests'` PASS. `ChatSendTests`에 429일 때 하루 횟수가 그대로인지 확인하는 기존 반환 경로 테스트가 없으면 `busyFromModelKeepsQuota`를 더한다(`model.reply`가 `new CustomException(AI_BUSY)`를 던지게 모킹 → 503, 사용량 0).
- [ ] **Step 5: 커밋** — `git commit -m "fix: OpenAI 요청 한도 초과를 사용자 많음 오류로 구분"`

### Task 4: 대기 시간을 넣은 만큼 서버·브라우저 시간 제한을 늘린다

**Files:**
- Modify: `backend/src/main/java/com/janovel/domain/chat/app/ChatSender.java` (같은 요청 자리 57초 → 75초)
- Modify: `frontend/src/chat-api.js` (`timeoutMs: 65_000` → `80_000`)
- Modify: `frontend/src/interview-query.js` (`timeoutMs: 35000` → `50_000`)
- Test: `frontend/test/chat-api.test.js`, `frontend/test/interview-query.test.js`

- [ ] **Step 1: 실패하는 테스트를 쓴다**
  - `chat-api.test.js`: `'문항 대화 전송은 AI 자리 대기와 응답을 합쳐 80초까지 기다린다'` — 가짜 `request`가 받은 옵션의 `timeoutMs`가 `80_000`이다.
  - `interview-query.test.js`: `'면접 키워드 추출은 AI 자리 대기를 포함해 50초까지 기다린다'` — 같은 방식으로 `50_000`.
- [ ] **Step 2: 실패 확인** — `npm --prefix frontend test` FAIL.
- [ ] **Step 3: 구현** — 위 값으로 바꾼다. `ChatSender.send`의 `Duration.ofSeconds(57)`을 `Duration.ofSeconds(75)`로 바꾸고 이유를 한 줄 주석으로 남긴다(대기 15초 + 모델 55초 + 저장).
- [ ] **Step 4: 통과 확인** — `npm --prefix frontend test`, `npm --prefix frontend run build`, `./gradlew test --tests '*ChatSendTests'` PASS.
- [ ] **Step 5: 커밋** — `git commit -m "fix: AI 자리 대기에 맞춰 대화와 키워드 추출의 시간 제한 조정"`

### Task 5: 마감 피크 부하 시험과 문서

**Files:**
- Create: `backend/src/test/java/com/janovel/domain/chat/api/ChatConcurrencyTests.java`
- Modify: `docs/planning/13-request-limits.md`, `backend/README.md`(AI 채팅 절), `docs/planning/01-product-plan.md`·`docs/planning/index.html`(현재 구현의 AI 채팅 문단, 머리말 판 번호)

**Interfaces:**
- Consumes: Task 2의 `AiSlots`, `AI_BUSY`.

- [ ] **Step 1: 부하 시험을 쓴다** (`@SpringBootTest(webEnvironment = RANDOM_PORT)`와 Java `HttpClient`로 실제 HTTP 요청을 동시에 보낸다. MockMvc는 동시 호출을 보장하지 않는다. `@MockitoBean ChatModel`. 실제 10초를 1/10로 줄여 모델 응답을 1초 늦춘다. `TestUsers.create()`로 사용자 100명을 만들어 사람마다 한 건씩 보낸다. 분당 제한과 하루 횟수에 걸리지 않게 하기 위해서다)
  - `steadyPeakHasNoFailures`: `@DisplayName("1분에 100건이 고르게 오는 마감 피크를 1/10 시간으로 재현하면 실패가 없다")` — 6초 동안 60ms 간격으로 100건을 보낸다. 모든 응답이 200이고, 모델을 동시에 부른 수의 최댓값이 16 이하다.
  - `burstFailsOnlyAsBusy`: `@DisplayName("100건이 한꺼번에 오면 일부는 AI_BUSY로 실패하되 다른 오류는 없고 실패한 사용자의 횟수는 그대로다")` — 이 테스트만 대기를 1초로 둔다(별도 `@Nested` 클래스와 `@TestPropertySource`). 응답은 200 또는 503 `AI_BUSY`뿐이고, 503을 받은 사용자의 그날 사용량은 0이다.
  - 두 테스트는 성공·실패 건수, 응답 시간 중앙값과 최댓값을 표준 출력으로 남긴다.
- [ ] **Step 2: 실행** — `./gradlew test --tests '*ChatConcurrencyTests' -i` PASS. 출력한 수치를 완료 보고에 적는다.
- [ ] **Step 3: 문서를 고친다**
  - 13: "공격성 요청 제한" 아래나 "동시 처리"에 AI 채팅·면접 키워드 추출이 서비스 전체 16자리를 함께 쓰고, 자리가 없으면 최대 15초 기다린 뒤 503 `AI_BUSY`를 준다고 적는다. OpenAI 429도 같은 오류다. 설정 키 두 개를 적는다. 머리말 수정일과 판 번호를 올린다.
  - 백엔드 README AI 채팅 절: 같은 내용과 설정 키, 시간 제한(75초·80초·50초).
  - 01 현재 구현의 AI 채팅 문단과 `index.html`의 같은 문단에 한 문장을 더하고 머리말 판 번호를 함께 올린다.
  - 커밋 전에 `4건`, `동시 4`, `Semaphore`, `연결할 수 없어요`로 docs·README를 검색해 남은 옛 설명을 고친다.
- [ ] **Step 4: 전체 검증** — `./gradlew test`, `npm --prefix frontend test`, `npm --prefix frontend run build` PASS.
- [ ] **Step 5: 커밋** — `git commit -m "docs: AI 동시 처리 16자리와 대기 규칙 반영, 부하 시험 추가"`
