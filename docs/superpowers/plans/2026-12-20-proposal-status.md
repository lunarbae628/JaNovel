# AI 수정안 반영 여부 표시 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 이전 대화의 AI 수정 구절마다 현재 본문 기준 상태(반영됨·미반영·판단 보류)를 붙이고, 오래된 전부 미반영 수정안은 한 줄로 줄인다.

**Architecture:** 순수 함수 클래스 `ProposalHistory`가 제안 당시 본문·수정안·현재 본문을 받아 이전 대화 문구를 만든다. `ChatMaterials`는 기존 `previousEdit` 대신 이 클래스를 호출한다. 첨삭 지시 `writing-revision.md`에 상태 표시를 읽는 원칙을 넣는다. DB와 화면은 바꾸지 않는다.

**Tech Stack:** Java 21, Spring Boot, JUnit 5, MockMvc(Testcontainers PostgreSQL)

**Spec:** `docs/superpowers/specs/2026-12-20-proposal-status-design.md`

## Global Constraints

- 상태 문구는 `[반영됨]`, `[미반영]`, `[판단 보류]`로 고정한다.
- 머리말은 섞여 있으면 `수정 제안(현재 본문 기준):`, 모두 같으면 `수정 제안(현재 본문에 반영됨):`·`수정 제안(현재 본문에 미반영):`·`수정 제안(판단 보류):`이다.
- 축약형은 `이전 수정 제안 N곳(현재 본문에 미반영): “첫 원문” → “첫 수정”`이고 각 문구는 30자를 넘으면 30자 + `…`로 자른다.
- 판별 대상은 `kind=chat`이고 `base_text`가 비어 있지 않은 AI 답변이다. 초안은 지금처럼 `candidate` 전체를 보낸다.
- 새 JUnit 테스트에는 한국어 `@DisplayName`을 단다.

## Review Focus

- 같은 문구가 본문에 두 번 이상 있는 구절 → 반영됐다고 단정하지 않고 판단 보류. (Task 1 `repeatedPhraseIsUndecided`)
- 사용자가 적용 후 그 구절을 다시 직접 고침 → 판단 보류. (Task 1 `rewrittenPhraseIsUndecided`)
- 삭제만 한 수정 구절(수정 후 문구가 빈 문자열) → 앞뒤 문맥으로 반영 여부 판별. (Task 1 `deletionUsesContext`)
- 아주 긴 본문 → 비교를 포기하고 지금처럼 상태 없이 보냄. (Task 1 `longBodyFallsBackWithoutStatus`)
- 경험 추출 요청 → 지금처럼 사용자 메시지만 보내 AI 수정안이 섞이지 않음. (Task 2 기존 테스트 유지)

---

### Task 1: `ProposalHistory`

**Files:**
- Create: `backend/src/main/java/com/janovel/domain/chat/app/ProposalHistory.java`
- Test: `backend/src/test/java/com/janovel/domain/chat/app/ProposalHistoryTests.java`

**Interfaces:**
- Produces: `static String describe(String base, String candidate, String current, boolean latest)` — `base`가 null·빈 문자열이면 `candidate`를 그대로 돌려준다.

- [ ] **Step 1: 실패하는 테스트 작성** (Spring 없이 순수 JUnit)
  - `currentEqualsCandidateMarksAllApplied`: base `"A 기획했습니다. B 운영했습니다."`, candidate `"A 준비했습니다. B 운영했습니다."`, current = candidate → `수정 제안(현재 본문에 반영됨):`와 `“기획했습니다.” → “준비했습니다.”` 포함, `[` 없음.
  - `currentEqualsBaseMarksAllUnapplied`: current = base, latest=true → `수정 제안(현재 본문에 미반영):` 포함.
  - `olderUnappliedIsCollapsed`: 두 구절을 고친 수정안, current = base, latest=false → 정확히 `이전 수정 제안 2곳(현재 본문에 미반영): “…” → “…”` 한 줄.
  - `mixedStatusesAreLabeledPerPhrase`: 두 구절 중 첫 구절만 current에 반영 → `수정 제안(현재 본문 기준):`, `- [반영됨]`, `- [미반영]` 포함.
  - `repeatedPhraseIsUndecided`, `rewrittenPhraseIsUndecided`, `deletionUsesContext`, `longBodyFallsBackWithoutStatus`(토큰 4,000개 초과 시 `[`·`현재 본문` 문구 없음, 기존 `수정 제안: “…” → “…”` 형식 또는 candidate 전체).
- [ ] **Step 2: 실패 확인** — `cd backend && ./gradlew test --tests '*ProposalHistoryTests'` → 컴파일 실패
- [ ] **Step 3: 구현** — 본문을 `\S+|\s+` 토큰으로 나눠 LCS로 바뀐 구간을 구한다(어느 쪽이든 4,000토큰 초과면 기존 `previousEdit` 결과를 그대로 반환). 구간마다 앞뒤 공백이 아닌 토큰 최대 2개를 문맥으로 붙여 수정 전·후 문구를 만들고, current에서 각각 정확히 한 번 나타나는지로 상태를 정한다. 기존 `ChatMaterials.previousEdit`는 이 클래스의 private 대체 경로로 옮긴다.
- [ ] **Step 4: 통과 확인** — 같은 명령 PASS
- [ ] **Step 5: 커밋** — `feat: 이전 AI 수정안의 구절별 반영 여부 판별`

### Task 2: 이전 대화와 첨삭 지시에 연결

**Files:**
- Modify: `backend/src/main/java/com/janovel/domain/chat/app/ChatMaterials.java`, `backend/src/main/resources/prompts/writing-revision.md`
- Test: `backend/src/test/java/com/janovel/domain/chat/api/ChatMaterialsTests.java`

**Interfaces:**
- Consumes: `ProposalHistory.describe(base, candidate, send.baseText(), latest)` — `latest`는 최신순 조회에서 처음 만난 `kind=chat` 수정안일 때 true.

- [ ] **Step 1: 실패하는 테스트 작성** — `@DisplayName("후속 요청은 이전 수정안을 현재 본문과 비교해 반영 여부를 함께 보낸다")`: 수정안 하나를 받은 뒤 (a) 원래 본문으로 다시 요청하면 마지막 이력에 `현재 본문에 미반영`, (b) 수정안을 반영한 본문으로 요청하면 `현재 본문에 반영됨`이 들어간다. 기존 `keepsEditsInHistoryWithoutRepeatingBody`, `distinguishesEditsToRepeatedPhrases`는 기대 문구를 새 형식에 맞춘다(바뀐 구절이 들어가고 바뀌지 않은 문단이 빠지는 의도는 유지).
- [ ] **Step 2: 실패 확인** — `./gradlew test --tests '*ChatMaterialsTests'` → 새 테스트 FAIL
- [ ] **Step 3: 구현** — `previousEdit` 호출부를 `ProposalHistory.describe`로 바꾸고 `writing-revision.md`의 "이전 제안을 이미 채택했다고 가정하지 않는다." 문장을 설계 문서의 원칙(현재 본문 최우선, 상태 표시의 의미, 미반영은 의사로 보지 않되 이유 없이 반복하지 않음, 언급하면 참고, 거절은 다시 요청할 때만)으로 바꾼다.
- [ ] **Step 4: 통과 확인** — `./gradlew test --tests '*ChatMaterialsTests' --tests '*OpenAiChatModelTests' --tests '*ProposalHistoryTests'` PASS
- [ ] **Step 5: 커밋** — `feat: 이전 대화에 AI 수정안 반영 여부를 표시`

### Task 3: 문서와 의사결정 기록

**Files:**
- Modify: `docs/planning/01-product-plan.md`(AI 채팅 항목, 머리말 판 번호), `docs/planning/index.html`, `docs/planning/05-local-agent-chat-review.md`(이전 대화 설명이 있으면), `docs/DECISION_LOG.md`(AI 제안 조정: 미반영 재제안 금지 → Codex 수정안 채택)

- [ ] **Step 1:** `git grep -nE "최근 메시지 8개|이전 대화|previousEdit|채택했다고 가정"`으로 관련 문장을 찾아 고친다.
- [ ] **Step 2:** `cd backend && ./gradlew test` 전체 PASS
- [ ] **Step 3: 커밋** — `docs: AI 수정안 반영 여부 표시와 결정 기록`
