# 서버를 원본으로 바꾸기 1단계 Implementation Plan

> 서버 원본 전환 1단계의 실행 기록이다. 예시 데이터에 상태를 넣는 현재 규칙은 [지원 상태 개편 계획](2026-12-06-application-status.md#task-1-서버-상태-테이블과-api)을 따른다.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 서버 기준 화면으로 옮기기 위한 기반을 깐다. 개발 계정의 예시 데이터를 서버가 넣고, 둘러보기를 없애 로그인해야만 쓰게 하고, TanStack Query와 공통 오류·저장 처리를 준비한다.

**Architecture:** 백엔드는 `local` 프로필에서 서버가 켜질 때 개발 계정과 예시 데이터를 기존 서비스로 만든다. 예시 데이터 내용은 JSON 리소스 한 파일에 둔다. 프론트는 로그인 전에는 로그인 화면만 보이고, 서버에 못 붙으면 오류와 **다시 시도**를 보인다. TanStack Query 제공자와 공통 도우미(오류 분류, 같은 자료 저장 순서, 상태 안내 컴포넌트)를 더하지만 화면은 아직 바꾸지 않는다(2단계부터).

**Tech Stack:** Spring Boot 4.2 / Java 21 / JdbcClient·기존 서비스 · React 19 / Vite / `@tanstack/react-query` 5.x / `node:test`

**Spec:** [docs/planning/15-server-source-frontend.md](../../planning/15-server-source-frontend.md)

## Global Constraints

- 원본은 서버다. 로그인 계정의 데이터를 새로 브라우저에 두는 코드를 더하지 않는다.
- 비밀번호 없이 들어가는 로그인 경로는 운영에 열지 않는다. 예시 데이터와 개발 로그인은 `local` 프로필에서만 켜진다.
- 예시 데이터는 이미 있으면 건드리지 않는다(두 번 실행해도 한 번만 들어감). 운영 DB에는 넣지 않는다.
- 새 의존성은 정확한 버전으로 고정한다(`package.json`이 `"react":"19.2.4"`처럼 고정하는 방식).
- 화면 문구는 꼭 필요한 정보와 동작만 둔다.
- 새·수정 JUnit 테스트는 한국어 `@DisplayName`. 프론트 `node:test` 이름에 의도를 드러낸다.
- 검증: 백엔드 `cd backend && ./gradlew test`, 프론트 `npm --prefix frontend test`, `npm --prefix frontend run build`.
- 커밋 `<type>: <한국어 요약>`, Co-Authored-By 줄 없음.

## Review Focus

1. **서버가 꺼진 채 앱을 연다.** 로그인 확인이 네트워크 오류로 실패하면 빈 로그인 화면이 아니라 "서버에 연결하지 못했어요"와 **다시 시도**가 보여야 한다(Task 2 테스트).
2. **로그인하지 않은 상태로 `#/applications` 같은 주소를 연다.** 예시 작업공간이 아니라 로그인 화면이 보이고, 로그인 뒤 그 주소로 돌아간다(Task 2).
3. **개발 DB를 초기화하고 서버를 다시 켠다.** 예시 데이터가 다시 생긴다. 이미 있으면 늘어나지 않는다(Task 1 테스트).
4. **자동 저장이 연달아 생긴다.** 같은 자료의 저장은 하나씩 나가고 마지막 내용만 남으며, 앞 응답의 버전으로 다음 `If-Match`를 보낸다(Task 3 테스트).
5. **운영 프로필에서 서버를 켠다.** 예시 데이터 초기화와 개발 로그인이 켜지지 않는다(Task 1 테스트).

---

### Task 1: 개발 계정 예시 데이터

**Files:**
- Create: `backend/src/main/resources/dev-seed/sample-workspace.json`
- Create: `backend/src/main/java/com/janovel/domain/auth/app/DevAccount.java` (개발 계정 찾기·만들기를 `DevLoginController`와 함께 씀)
- Create: `backend/src/main/java/com/janovel/global/devseed/DevSeed.java` (`@Profile("local")`, `ApplicationRunner`)
- Modify: `backend/src/main/java/com/janovel/domain/auth/api/DevLoginController.java` (`DevAccount` 사용)
- Create: `frontend/scripts/export-dev-seed.mjs` (한 번 쓰는 변환 스크립트. `seed.js`의 예시를 JSON으로 뽑는다)
- Test: `backend/src/test/java/com/janovel/global/devseed/DevSeedTests.java`

**Interfaces:**
- Produces:
  - `DevAccount.findOrCreate() -> long userId`: 지금 `DevLoginController`의 `users.findOrCreate("dev", "local-dev", "dev@janovel.local", "개발 사용자")`를 옮긴 것
  - `DevSeed.run(...)`: 개발 계정의 지원 건이 하나도 없을 때만 JSON 내용을 넣는다.
  - JSON 모양(구현자가 필요한 칸을 더해도 된다):
    ```json
    {"applications":[{"company":"모노랩","role":"Java / Spring 백엔드","deadline":{"kind":"fixed","date":"2026-11-20","time":null},
      "sections":[{"title":"주요 업무","body":"..."}],"stages":["서류 전형","..."],"status":"서류 전형",
      "questions":[{"prompt":"...","limit":700,"writing":{"versions":[{"name":"데이터 정합성 경험","steps":[
        {"draft":"..."},{"snapshot":{"title":"첫 초안","description":"..."}}]}],"open":"데이터 정합성 경험"}}],
      "events":[{"title":"기술 면접","type":"면접","date":"2026-11-12","time":"14:00","note":""}],
      "interview":{"source":"","questions":[{"id":"example-1","prompt":"...","basis":"제출본 Q2","answer":"..."}],"records":[]}}]}
    ```
  - 넣는 경로는 기존 서비스를 그대로 쓴다: `ApplicationService.register`·`changeProgress`, `WritingHistory`의 `saveDraft`·`createSnapshot`·`createVersion`·`combine`·`openVersion`, 일정 `ScheduleItems`, 면접 `InterviewPreparations`. SQL로 직접 넣지 않는다. 서비스 검증을 그대로 통과해야 화면과 같은 데이터가 된다.

예시 내용은 지금 `frontend/src/seed.js`의 `seedStore()`(지원 건 4개, 모노랩의 작성 이력과 비교용 문항 `createMonolabComparisonQuestion`, 솔빛테크·브릭스의 일정, 솔빛테크 면접 준비 예시 `interviewFor`)와 같게 한다. `export-dev-seed.mjs`로 `seedStore()`를 실행해 JSON을 만든 뒤 손으로 다듬어도 된다. 스크립트는 `frontend/scripts/`에 남긴다. 서버가 표현할 수 없는 브라우저 전용 칸(예: 분기 색, `example` 표시, 결과 이름)은 버리고 보고서에 적는다.

- [ ] **Step 1: 실패하는 테스트** — `DevSeedTests`(`@SpringBootTest`, `@ActiveProfiles("local")`, TestcontainersConfiguration)
  - `개발 계정에 예시 지원 건 4개와 작성 이력·일정·면접 준비를 넣는다`: 지원 건 4개, 모노랩 첫 문항의 버전 수와 스냅샷 수가 JSON과 같고, 일정 2개, 솔빛테크 면접 준비 질문 수가 JSON과 같다.
  - `두 번 실행해도 한 번만 넣는다`: `run`을 두 번 불러도 지원 건 4개
  - `개발 계정에 지원 건이 이미 있으면 넣지 않는다`
  - `local 프로필이 아니면 예시 데이터 초기화가 없다`: 기본 프로필 컨텍스트에 `DevSeed` 빈이 없다.
- [ ] **Step 2: 실패 확인** — `./gradlew test --tests '*DevSeedTests'` → FAIL(클래스 없음)
- [ ] **Step 3: JSON, `DevAccount`, `DevSeed`를 구현하고 `DevLoginController`가 `DevAccount`를 쓰게 한다.**
- [ ] **Step 4: 통과 확인** — 같은 명령, 이어서 `./gradlew test` → PASS
- [ ] **Step 5: 커밋** — `feat: 로컬 개발 계정에 예시 데이터 넣기`

---

### Task 2: 로그인해야 쓰는 앱과 서버 연결 오류 화면

**Files:**
- Modify: `frontend/src/main.jsx` (`Root`: 로그인 전에는 로그인 화면만, 로그인 확인이 네트워크 오류면 오류 화면)
- Modify: `frontend/src/pages/Auth.jsx` (**둘러보기** 링크 제거)
- Create: `frontend/src/root-state.js` (순수 함수)
- Test: `frontend/test/root-state.test.js`

**Interfaces:**
- Produces: `rootView({loading, user, error}) -> 'loading' | 'unreachable' | 'login' | 'app'`
  - `auth.refresh()`가 계정을 주면 `'app'`, `null`(로그인 안 됨)이면 `'login'`, 예외(네트워크·5xx)면 `'unreachable'`
- 로그인 전 주소(`#/applications` 등)로 들어오면 로그인 화면을 보이고, 로그인 뒤 그 주소로 돌아가게 한다. 이미 있는 `auth.takeReturnPath()` 흐름을 쓴다(`Auth.jsx`, `main.jsx` 참고).
- 오류 화면 문구는 "서버에 연결하지 못했어요"와 **다시 시도** 버튼 하나다. **다시 시도**는 `auth.refresh()`를 다시 부른다.
- 로그인 전 예시 작업공간(`STORE_KEY`, `seedStore`)은 이제 화면에 쓰이지 않는다. 코드는 4단계에서 지우므로 이번에는 남긴다. 단, 로그인 전 경로에서 `loadStore(STORE_KEY)`를 부르지 않게 한다.

- [ ] **Step 1: 실패하는 테스트** — `root-state.test.js`
  - `계정이 있으면 앱을 보인다`, `로그인하지 않았으면 로그인 화면을 보인다`, `로그인 확인이 네트워크 오류면 서버 연결 오류를 보인다`, `확인 중이면 불러오는 중을 보인다`
- [ ] **Step 2: 실패 확인** — `npm --prefix frontend test` → FAIL(모듈 없음)
- [ ] **Step 3: 구현한다.** `Root`가 `rootView`로 화면을 고른다. 로그인 화면을 그릴 때 `App`(작업공간)을 마운트하지 않는다.
- [ ] **Step 4: 통과 확인** — `npm --prefix frontend test`, `npm --prefix frontend run build` → PASS
- [ ] **Step 5: 커밋** — `feat: 둘러보기를 없애고 로그인해야 쓰게 하기`

---

### Task 3: TanStack Query와 공통 도우미

**Files:**
- Modify: `frontend/package.json`, `frontend/package-lock.json` (`@tanstack/react-query` 5.x 정확한 버전)
- Create: `frontend/src/query-client.js`
- Create: `frontend/src/server-errors.js`
- Create: `frontend/src/save-queue.js`
- Create: `frontend/src/components/ServerState.jsx`
- Modify: `frontend/src/main.jsx` (`App`을 `QueryClientProvider`로 감쌈. 계정이 바뀌면 캐시를 비움)
- Test: `frontend/test/server-errors.test.js`, `frontend/test/save-queue.test.js`

**Interfaces:**
- Produces:
  - `createQueryClient() -> QueryClient`: 받기 실패는 한 번 다시 시도, 창으로 돌아오면 다시 받기, 뮤테이션은 다시 시도하지 않음. `409`·`4xx`는 다시 시도하지 않는다.
  - `serverErrorKind(error) -> 'offline' | 'conflict' | 'invalid' | 'notFound' | 'auth' | 'server'`
    - status 없음(네트워크·시간 초과) → `'offline'`, `409` → `'conflict'`, `400`·`413`·`415` → `'invalid'`, `404` → `'notFound'`, `401`·`403` → `'auth'`, `5xx` → `'server'`
  - `serverErrorMessage(error) -> string`: `'invalid'`는 서버 `message`, `'offline'`·`'server'`는 "서버에 연결하지 못했어요. 다시 시도해 주세요.", `'conflict'`는 "다른 곳에서 바뀌었어요."
  - `createSaveQueue(save) -> {push(value), flush() -> Promise, pending() -> boolean}`
    - `save(value, version) -> Promise<{version}>`
    - 한 번에 하나만 보낸다. 보내는 중에 `push`가 여러 번 오면 마지막 값만 남겨 앞 저장이 끝난 뒤 보낸다.
    - 앞 저장 응답의 `version`을 다음 저장에 넘긴다.
    - 저장이 실패하면 그 값을 버리지 않고 남겨 두고 오류를 돌려준다. 다음 `push`나 `flush`가 다시 보낸다.
  - `<ServerState query={...} onRetry={...} onReload={...}>`: 받는 중 → "불러오는 중", 받기 실패 → 오류 문구와 **다시 시도**, 충돌 → "다른 곳에서 바뀌었어요"와 **다시 불러오기**. 성공하면 `children`을 그린다. 문구는 이 셋뿐이다.
- 이 단계에서는 화면에 쓰지 않는다. 2단계부터 쓴다.

- [ ] **Step 1: 실패하는 테스트**
  - `server-errors.test.js`: 위 상태별 분류와 문구
  - `save-queue.test.js`
    - `보내는 중에 들어온 저장은 마지막 값만 앞 저장이 끝난 뒤 보낸다`: 첫 `save`를 붙잡아 둔 채 `push` 3번 → 끝난 뒤 `save`가 마지막 값으로 1번만 더 불린다.
    - `앞 저장의 새 버전으로 다음 저장을 보낸다`
    - `저장이 실패하면 값을 남겨 두고 flush가 다시 보낸다`
    - `flush는 남은 저장이 모두 끝나면 끝난다`
- [ ] **Step 2: 실패 확인** — `npm --prefix frontend test` → FAIL
- [ ] **Step 3: 의존성을 더하고 구현한다.** `QueryClientProvider`는 계정별 작업공간 키가 바뀌면 새 `QueryClient`로 갈아 끼운다(지금 `App`이 `key={workspace}`로 다시 그려지는 자리).
- [ ] **Step 4: 통과 확인** — `npm --prefix frontend test`, `npm --prefix frontend run build` → PASS
- [ ] **Step 5: 커밋** — `feat: TanStack Query와 서버 오류·저장 순서 도우미 추가`

---

### Task 4: 서버에 없는 데이터 목록, 브라우저 확인, 문서

**Files:**
- Modify: `docs/planning/15-server-source-frontend.md` ("서버에 없는 데이터" 목록 확정, 수정일)
- Modify: `docs/planning/01-product-plan.md` 현재 구현(둘러보기 없음, 개발 계정 예시 데이터), `docs/planning/index.html`
- Modify: `frontend/README.md`, `backend/README.md` (개발 계정 예시 데이터, 로그인 필요)
- Modify: `docs/DECISION_LOG.md`
- Create: `_workspace/experience-selection-demo/check-server-source-stage1.mjs` (Git 제외)

- [ ] **Step 1: 서버에 없는 데이터 목록** — `frontend/src/model.js`의 `validateStore`와 각 화면이 store에 쓰는 칸을 읽고, 서버 API(`backend/.../api/*Controller.java`)와 맞대어 서버에 없는 칸을 모두 적는다. 칸마다 "서버로 옮김(어느 단계, 필요한 API)" 또는 "브라우저에 둠(화면 설정)" 또는 "버림(이유)"을 정해 설계 15의 "서버에 없는 데이터"에 표로 적는다. 판단이 갈리는 칸은 보고서에 따로 적는다.
- [ ] **Step 2: 브라우저 확인** — 개발 DB를 초기화하지 않는다. 서버(`local`)와 프론트를 띄워 Playwright로 확인한다. 기존 스크립트 설정은 `_workspace/experience-selection-demo/check-schedule-interview-sync.mjs`를 참고한다.
  1. 로그인하지 않고 `#/applications`를 열면 로그인 화면이 보이고 **둘러보기**가 없다. **개발 계정으로 로그인**하면 `#/applications`로 돌아간다.
  2. 개발 계정의 지원 건 목록에 예시 지원 건 4개가 서버에서 와서 보인다. 모노랩 문항의 작성 이력(버전·스냅샷)과 솔빛테크 면접 준비 예시가 보인다. (기존 개발 계정 데이터가 있어 예시가 들어가지 않았으면, 그 사실을 보고하고 예시가 들어가는지는 Task 1 테스트로 갈음한다.)
  3. 백엔드를 끈 채 새로 열면 "서버에 연결하지 못했어요"와 **다시 시도**가 보이고, 백엔드를 켠 뒤 **다시 시도**하면 들어간다.
- [ ] **Step 3: 문서** — 위 파일을 고친다. `둘러보기`, `seedStore`, `예시 데이터`, `로그인 전`으로 `docs/`, README, `AGENTS.md`를 검색해 둘러보기를 전제로 한 문장을 고친다. 의사결정 로그에 "[2026-12-04] 서버를 원본으로 바꾸기 1단계: 기반과 개발 계정 예시 데이터"를 남긴다(TanStack Query 도입, 예시 데이터 초기화 방식과 JSON 리소스, 둘러보기 제거, 검증 결과).
- [ ] **Step 4: 전체 검증** — 백엔드·프론트 테스트와 빌드
- [ ] **Step 5: 커밋** — `docs: 서버를 원본으로 바꾸기 1단계 문서 갱신`
