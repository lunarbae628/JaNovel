# JaNovel MCP 구현 계획

> 당시 구현 계획의 기록이다. 웹 화면 주소는 [프론트 가이드](../../../frontend/README.md#화면-주소)를 따른다.

수정일 2026-12-14

> 실행자는 `superpowers:executing-plans` 또는 `superpowers:subagent-driven-development`로 작업별 체크박스를 진행한다. **새 화면(Task 7~8)은 Task 6의 레퍼런스 조사를 사용자에게 보고하고 확인받은 뒤에 시작한다.** 실제 ChatGPT·Claude 연결(Task 10)은 사용자가 한다.

**목표** — 사용자가 ChatGPT·Claude에 JaNovel MCP를 한 번 연결해 두면, 쓰던 AI 대화에서 **경험 가져오기·공고 등록·일정 추가**를 한다. JaNovel이 OAuth 인가 서버가 되어 연결할 때 사용자가 허용할 작업을 고른다. 가져온 경험은 바로 저장하지 않고 **받은 경험**에 두었다가 사용자가 웹에서 고른 것만 내 경험에 넣는다. 경험 가져오기 안내는 MCP 연결을 먼저 보여 주고, 붙여넣기는 MCP를 쓸 수 없는 사용자의 경로로 남긴다.

**구조** — 인가 서버는 Spring Authorization Server(Spring Security 7.2의 `spring-security-oauth2-authorization-server`, Boot 스타터 `spring-boot-starter-security-oauth2-authorization-server`)로 만든다. 클라이언트는 동적 등록(RFC 7591)으로 받고, 토큰은 DB에서 찾는 불투명 토큰이다. 동의 화면은 React에 두고, 사용자가 허용하면 서버가 그 요청 하나에만 쓰이는 승인을 세션에 넣은 뒤 `/oauth2/authorize`로 보낸다. MCP 엔드포인트 `/mcp`는 Spring AI의 MCP 서버 스타터(`org.springframework.ai:spring-ai-starter-mcp-server-webmvc` 2.1.0, Boot 4.2.0 기준, 내부는 공식 MCP Java SDK 2.2.0)로 연다. 프로토콜은 `STATELESS`이고 도구는 `@McpTool` 메서드로 선언한다. Spring AI의 모델 호출 기능은 쓰지 않고 지금의 OpenAI 호출 코드는 그대로 둔다. 도구는 기존 서비스(`Applications.register`, `ScheduleItems`, `Experiences`)를 그대로 부른다.

**기술** — Spring Boot 4.2·Spring Security 7.2·JdbcClient·PostgreSQL·MockMvc, Spring AI MCP 서버 2.1.0, React·TanStack Query 5·node:test. [AI 방향과 연결 — 내 AI에서 JaNovel 쓰기(MCP)](../../planning/05-local-agent-chat-review.md#내-ai에서-janovel-쓰기-mcp) · [인증 기획 — JaNovel MCP 커넥터](../../planning/10-authentication-plan.md) · [A1 MCP 실험 서버](../../../_workspace/mcp-spike/README.md)

## 이미 정한 것 (기획 문서·사용자 결정)

- MCP에는 **추가만** 연다. 도구는 경험 가져오기, 공고 등록, 일정 추가, 지원 건 목록 읽기, 일정 목록 읽기뿐이다. 수정·삭제와 자소서 본문·버전·제출본·내 경험·개인 설정·맥락 읽기는 열지 않는다.
- 초안·첨삭은 MCP로 열지 않는다.
- 토큰 범위는 작업별로 나누고 사용자가 연결할 때 고른다. URL에 사용자 신원을 대신하는 장기 토큰을 두지 않는다.
- ChatGPT는 리프레시 토큰과 `offline_access`를 메타데이터에 노출해야 재인증 없이 유지된다. Claude 콜백은 `https://claude.ai/api/mcp/auth_callback`이다.
- MCP로 받은 경험은 내 경험과 분리된 **받은 경험**에 둔다. 사용자가 저장하거나 지울 때까지 남기고 기한을 두지 않는다(2026-12-09 사용자 결정. 이전 기획의 "정한 기간 뒤 자동 삭제"를 바꿨다). 로그에 항목 내용을 남기지 않는다.
- 'AI가 추가함' 표시는 두지 않는다(2026-12-09 사용자 결정). MCP로 만든 지원 건·일정도 웹에서 만든 것과 똑같이 보이고 웹에서 고치거나 지운다.
- 공고 등록 입력은 웹 등록 요청(`ApplicationRegistration`)과 같고 원문 링크는 필수다. 틀리면 필드별 오류를 돌려줘 AI가 고쳐 다시 부르게 한다. 도구 설명에 JaNovel 추출 규칙(게시일·접수 시작일은 마감일이 아님, 확인하지 못한 값은 빈칸, 문항은 원문 그대로, 직무가 여러 개면 사용자에게 물어 하나만)을 적는다. MCP 호출로 JaNovel 추출 모델을 실행하지 않는다.
- 붙여넣기 가져오기는 MCP를 쓸 수 없는 사용자를 위해 남긴다.
- 출처(어느 AI에서 왔는지)는 기록하지 않는다.

## 이 계획에서 정한 것 (리뷰 때 확인)

- **범위(scope)는 작업 세 개다.** `experiences.import`(경험 가져오기), `postings.add`(공고 등록), `schedule.add`(일정 추가)와 `offline_access`. 지원 건 목록 읽기는 `postings.add`나 `schedule.add`가 있으면, 일정 목록 읽기는 `schedule.add`가 있으면 쓸 수 있다. 동의 화면에서 세 작업을 체크박스로 고르고 처음에는 모두 켜 둔다.
- **도구 목록은 범위와 상관없이 모두 보인다.** SDK 입력 검증을 통과한 요청으로 허용하지 않은 도구를 부르면 오류 결과(`isError`)로 "연결할 때 이 작업을 허용하지 않았어요. JaNovel 설정에서 연결을 끊고 다시 연결해 주세요."를 돌려준다.
- **토큰.** 액세스 토큰은 불투명 토큰 1시간, 리프레시 토큰은 30일이고 쓸 때마다 바꾼다(재사용 불가). 공개 클라이언트(`token_endpoint_auth_method=none`, PKCE)에도 리프레시 토큰을 준다. 웹 API의 JWT와 MCP 토큰은 서로의 엔드포인트에서 401이다.
- **클라이언트 등록.** `/oauth2/register`는 인증 없이 열되 `redirect_uris`가 모두 허용 목록(`janovel.mcp.allowed-redirect-uris`)에 있어야 한다. 기본값은 `https://claude.ai/api/mcp/auth_callback`, `https://claude.com/api/mcp/auth_callback`, `https://chatgpt.com/connector_platform_oauth_redirect`다. ChatGPT 주소는 Task 10에서 실제 등록 요청으로 확인해 고친다. 등록은 IP별 1시간 20회로 제한한다. `client_name`이 없으면 "이름 없는 앱"으로 보인다.
- **동의 흐름.**
  1. `/oauth2/authorize`에 로그인 세션 없이 오면 `{frontendUrl}#/connect?continue=<인가 요청 주소>`로 보낸다.
  2. 연결 화면은 로그인이 안 돼 있으면 `continue`를 `sessionStorage`에 두고 로그인으로 보낸 뒤 돌아온다.
  3. 연결 화면은 `GET /api/mcp/clients/{clientId}`로 앱 이름과 돌아갈 주소의 호스트를 보여 주고, 사용자가 작업을 골라 **연결**을 누르면 `POST /api/mcp/approvals`(웹 JWT)를 부른다.
  4. 서버는 요청의 `client_id`·`redirect_uri`·`state`·`code_challenge`와 고른 범위를 세션 승인(`McpApproval`)으로 저장하고, 고른 범위로 `scope`를 바꾼 인가 주소를 돌려준다. 승인은 5분 동안 한 번만 쓰인다.
  5. 브라우저가 그 주소로 가면 인가 서버가 승인과 요청을 대조해 같을 때만 코드를 발급한다. 다르면 `access_denied`다.
  - Spring Authorization Server의 기본 동의 화면은 쓰지 않는다(`requireAuthorizationConsent(false)`). **취소**는 화면만 닫는다.
- **받은 경험.** `experience_inbox` 테이블에 둔다. 계정당 1,000개까지이고, 내 경험 한도도 500개에서 1,000개로 올린다(2026-12-09 사용자 결정). 받은 경험이 1,000개를 넘으면 도구가 "JaNovel에서 받은 경험을 먼저 정리해 주세요."를 돌려준다. 같은 분류·제목·기간이 이미 대기 중이면 건너뛴다. 저장하면 `clientId`가 `inbox-{id}`인 내 경험이 된다.
- **같은 요청의 반복.** AI가 같은 공고·일정을 다시 보내면 새로 만들지 않고 처음 만든 것을 돌려준다. 키는 정규화한 입력 JSON의 SHA-256이다. 공고는 `applications.mcp_request_key`, 일정은 `clientId = "mcp-" + 앞 32자`로 쓴다. 이미 있는 일정은 덮어쓰지 않는다(사용자가 웹에서 고쳤을 수 있다).
- **MCP 도구는 상태 없이 처리한다.** 요청마다 토큰으로 사용자를 확인하고 처리를 끝낸다. 서버가 연결마다 MCP 세션(`Mcp-Session-Id`)을 기억하지 않으므로, 서버를 다시 띄워도 AI 쪽 연결이 끊기지 않는다. OAuth 연결(누가 어떤 앱에 무엇을 허용했는지)은 DB에 저장한다.
- **연결된 AI.** 설정 화면에 연결된 앱(이름, 허용한 작업, 연결한 날)과 **연결 끊기**를 둔다. 끊으면 그 앱의 토큰을 모두 지워 다음 호출부터 401이다.
- **요청 제한.** SDK 입력 검증을 통과한 MCP 도구 호출은 사용자별 1분 30회다(`RequestRateLimiter.Target.MCP`). 넘으면 도구 오류 결과로 몇 초 뒤 다시 하라고 알린다.
- **주소.** 공개 주소는 `janovel.mcp.public-url`(기본 `http://localhost:5173`)이고 발급자(issuer)도 같다. 메타데이터는 `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource/mcp`다. 401 응답의 `WWW-Authenticate`에 `resource_metadata`를 넣는다. 개발 중에는 Vite가 `/.well-known`·`/mcp`·`/oauth2`를 백엔드로 넘긴다.
- **로컬 실연결.** 터널(`cloudflared`)로 5173을 열고 `janovel.mcp.public-url`을 터널 주소로 띄운다. Google 로그인 콜백은 터널 주소에 등록돼 있지 않으므로 로컬 실연결은 개발 계정 로그인으로 한다. 터널은 실험하는 동안만 연다.

## 공통 기준

- 구현 전 해당 작업의 테스트를 먼저 실행해 기대한 이유로 실패하는지 확인하고, 구현 후 같은 명령을 다시 실행한다. JUnit에는 한국어 `@DisplayName`을 단다. node:test 이름에는 사용자가 볼 수 있는 결과를 적는다.
- 스키마는 V1에 직접 넣고 [DBML](../../planning/posting-reference-proposal.dbml)도 맞춘다. **스키마 변경은 Task 1에 모아 개발 DB를 한 번만 초기화한다.** 로컬 개발 PostgreSQL만 초기화하고 MinIO 볼륨은 보존한다. 완료 보고에 지운 데이터 범위를 적는다.
- 토큰 값, 인가 코드, 경험·공고·일정 내용은 로그에 남기지 않는다. 도구 호출 로그는 사용자 id, 도구 이름, 건수, 결과만 남긴다.
- API는 [API 개발 순서](../../../AGENTS.md#api-개발-순서)를 따른다. `/oauth2/**`·`/.well-known/**`·`/mcp`는 Swagger에 넣지 않는다.
- 화면 문구는 꼭 필요한 정보와 동작만 둔다.
- 의사결정 로그는 `AGENTS.md` 규칙을 따른다. 커밋 메시지에 공동 작성자 줄을 넣지 않는다.

## 리뷰에서 확인할 조건

| 조건 | 기대 결과 | 작업 |
|---|---|---|
| 승인한 뒤 5분 안에 다른 앱(다른 `client_id`·`redirect_uri`)이나 더 넓은 `scope`로 `/oauth2/authorize`를 연다. 같은 승인으로 두 번 연다 | 코드를 주지 않는다. 승인은 대조가 맞는 한 번에만 쓰인다 | 2 |
| 웹 JWT로 `/mcp`를 부르거나 MCP 토큰으로 `/api/applications`를 부른다 | 둘 다 401 | 2, 3 |
| AI가 네트워크 오류로 같은 공고·일정 추가를 다시 보낸다 | 지원 건·일정이 하나만 생기고 두 번째 호출도 같은 id를 돌려준다 | 4 |
| 설정에서 연결을 끊은 직후 그 앱이 액세스 토큰이나 리프레시 토큰을 쓴다 | 바로 401·`invalid_grant`다 | 3, 5 |
| 다른 계정의 받은 경험 id로 저장·삭제한다 | 없는 것과 같게 다룬다(저장 0건) | 5 |

---

## Task 1. 스키마: 인가 서버, 받은 경험, 공고 요청 키

**파일**
- 수정: `backend/src/main/resources/db/migration/V1__initial_schema.sql`, `docs/planning/posting-reference-proposal.dbml`
- 테스트: `backend/src/test/java/com/janovel/InitialSchemaTests.java`

**스키마**

```sql
-- Spring Authorization Server의 JDBC 저장소 표준 DDL(oauth2-registered-client-schema.sql,
-- oauth2-authorization-schema.sql)을 PostgreSQL 형식으로 그대로 옮긴다. blob 열은 text로 둔다.
CREATE TABLE oauth2_registered_client (...);
CREATE TABLE oauth2_authorization (...);   -- principal_name에 사용자 id 문자열

CREATE TABLE experience_inbox (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category, title, organization, period, situation, task, action, result, content
    -- experiences와 같은 타입·기본값·칸 CHECK
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX experience_inbox_user_idx ON experience_inbox (user_id, id);

-- applications의 CREATE TABLE에 열을 더한다(V1 직접 수정)
mcp_request_key varchar(64), UNIQUE (user_id, mcp_request_key)
```

- [x] `InitialSchemaTests`에 테스트를 더한다: `experience_inbox`가 경험·프로젝트의 `content`와 학력의 STAR 칸을 거부한다. 같은 사용자의 같은 `mcp_request_key`로 지원 건 두 개를 넣으면 실패하고, 다른 사용자는 성공한다. 사용자를 지우면 받은 경험이 함께 지워진다.
- [x] 실패를 확인하고 V1·DBML을 고친 뒤 통과시킨다. `./gradlew test --tests '*InitialSchemaTests'`
- [x] 로컬 개발 PostgreSQL을 초기화하고 백엔드를 띄워 Flyway와 JPA validate가 통과하는지 본다.
- [x] 커밋: `feat: MCP 인가와 받은 경험 스키마`

## Task 2. 인가 서버와 연결 승인

**파일**
- 수정: `backend/build.gradle`(`spring-boot-starter-security-oauth2-authorization-server`), `backend/src/main/java/com/janovel/global/security/SecurityConfig.java`(인가 서버 체인을 `@Order(0)`으로 앞에 두고, 기존 `/oauth2/**` Google 로그인 체인과 경로가 겹치지 않게 `securityMatcher`를 좁힌다), `backend/src/main/resources/application.yml`
- 새로 만들기 (`com.janovel.domain.mcp.auth`):
  - `McpProperties` — `janovel.mcp.public-url`, `allowed-redirect-uris`, `access-token-ttl`(PT1H), `refresh-token-ttl`(P30D)
  - `McpScopes` — 상수 `EXPERIENCES_IMPORT`, `POSTINGS_ADD`, `SCHEDULE_ADD`, `OFFLINE_ACCESS`와 `Set<String> WORK`
  - `AuthorizationServerConfig` — JDBC `RegisteredClientRepository`·`OAuth2AuthorizationService`, 클라이언트 등록 켜기(허용 목록 검사, 등록 클라이언트의 `TokenSettings`: 불투명 토큰, TTL, `reuseRefreshTokens(false)`, 공개 클라이언트에 리프레시 토큰 발급), 미인증 진입점 → `#/connect?continue=`
  - `McpApproval`(record: userId, clientId, redirectUri, state, codeChallenge, `Set<String>` scopes, expiresAt) — 세션 속성 하나
  - `McpApprovalValidator` — 인가 코드 요청 검증에 끼워 승인과 대조하고, 맞으면 세션에서 지운다
  - `McpConnectController` — `GET /api/mcp/clients/{clientId}` → `McpClientView(name, redirectHost)`, `POST /api/mcp/approvals`(`McpApprovalRequest(authorizeUrl, scopes)`) → `McpApprovalResult(authorizeUrl)`. 세션을 만들고 `SecurityContext`에 사용자 id 주체를 넣는다.
  - `RegistrationRateLimitFilter` — IP별 1시간 20회
- 테스트: `backend/src/test/java/com/janovel/domain/mcp/auth/McpAuthorizationFlowTests.java`

**Interfaces**
- Produces: `McpScopes`의 범위 이름, `OAuth2AuthorizationService` 빈(Task 3·5가 토큰 조회·삭제에 쓴다), 주체 이름 = 사용자 id 문자열.

- [x] 실패하는 MockMvc 흐름 테스트를 쓴다.
  - `허용한 주소로 등록하고 승인하면 PKCE 코드로 토큰과 리프레시 토큰을 받는다`: `/oauth2/register` 201 → 로그인 없이 `/oauth2/authorize` 302 `…#/connect?continue=` → 웹 JWT로 `/api/mcp/approvals`(범위 `experiences.import`) → 세션으로 `/oauth2/authorize` 302 `code=` → `/oauth2/token` 응답에 `access_token`, `refresh_token`, `scope == "experiences.import offline_access"`.
  - `리프레시 토큰은 한 번만 쓸 수 있다`
  - `허용 목록에 없는 redirect_uri는 등록을 거부한다`(400 `invalid_redirect_uri`)
  - `승인과 다른 앱·더 넓은 범위·두 번째 사용은 코드를 받지 못한다`
  - `웹 JWT 없이 승인을 만들 수 없다`(401), `메타데이터에 offline_access와 S256과 등록 주소가 있다`
- [x] 구현하고 통과시킨다. `./gradlew test --tests '*McpAuthorizationFlowTests'`, 기존 인증 테스트도 함께 돌린다.
- [x] 커밋: `feat: MCP 연결용 OAuth 인가 서버`

## Task 3. MCP 엔드포인트와 읽기 도구

**파일**
- 수정: `backend/build.gradle`(`org.springframework.ai:spring-ai-starter-mcp-server-webmvc:2.1.0`. Spring AI BOM을 쓰면 그 버전으로 맞춘다), `application.yml`(`spring.ai.mcp.server`: `protocol: STATELESS`, `name: janovel`, 엔드포인트 `/mcp`), `SecurityConfig.java`(`/mcp` 체인: 불투명 토큰 조회, 보호 리소스 메타데이터, 401의 `WWW-Authenticate: Bearer resource_metadata="…"`), `RequestRateLimiter.java`(대상별 한도: `MCP`는 30)
- 새로 만들기 (`com.janovel.domain.mcp.server`):
  - `McpTokenIntrospector` — `OAuth2AuthorizationService.findByToken(token, ACCESS_TOKEN)`로 찾고, 만료·무효면 401. 주체 = 사용자 id, 권한 = `SCOPE_` + 범위
  - `McpCaller(long userId, Set<String> scopes)`와 `static McpCaller current()` — 요청 스레드의 `SecurityContextHolder`에서 읽는다
  - `McpToolGuard` — `void check(McpCaller caller, String... anyOfScopes)`(허용 안 함·요청 제한이면 도구 오류로 끝낸다), 입력 검증 오류를 필드별 오류 결과로 바꾸기, 내용 없는 호출 로그
  - `ApplicationTools.listApplications()`(`@McpTool(name = "list_applications")`: id, 회사, 직무, 상태 이름, 마감일), `ScheduleTools.listSchedules(from, to)`(`list_schedules`, 최대 93일)
  - 모든 도구에 `@McpTool.annotations`로 `readOnlyHint`·`destructiveHint=false`를 단다.
  - Spring AI의 자동 설정이 만드는 엔드포인트가 `/mcp` 보안 체인 안에 들어오는지, 상태 없는 모드에서 요청 스레드의 보안 컨텍스트를 도구 메서드에서 읽을 수 있는지 첫 테스트로 확인한다. 읽을 수 없으면 Spring AI가 도구 메서드에 넘겨 주는 요청 문맥에서 꺼내는 방식으로 바꾼다.
- 테스트: `backend/src/test/java/com/janovel/domain/mcp/server/McpEndpointTests.java`

**Interfaces**
- Consumes: Task 2의 `OAuth2AuthorizationService`, `McpScopes`
- Produces: `McpCaller`, `McpToolGuard` — Task 4의 도구 메서드가 쓴다.

- [x] 실패하는 테스트를 쓴다(토큰은 Task 2 흐름을 돕는 테스트 헬퍼로 발급).
  - `토큰 없이 부르면 401과 보호 리소스 메타데이터 주소를 준다`, `웹 JWT로는 401`, `MCP 토큰으로 /api/applications는 401`
  - `tools/list에 다섯 도구만 있다`(`list_applications`, `list_schedules`, `add_posting`, `add_schedule`, `import_experiences`; Task 4 전까지는 앞의 둘만 검사)
  - `list_applications는 내 지원 건만 준다`, `schedule.add만 허용한 토큰으로 list_applications는 되고 postings.add 전용 도구는 허용하지 않았다는 오류다`
  - `1분에 31번째 호출은 다시 할 시간을 알려 준다`
- [x] 구현하고 통과시킨다. `./gradlew test --tests '*McpEndpointTests'`
- [x] MCP Inspector(`npx @modelcontextprotocol/inspector`)로 로컬 `/mcp`에 OAuth로 붙어 도구 목록이 보이는지 확인한다.
- [x] 커밋: `feat: MCP 엔드포인트와 목록 읽기 도구`

## Task 4. 쓰기 도구: 공고 등록, 일정 추가, 경험 가져오기

**파일**
- 수정 (`com.janovel.domain.mcp.server`): `ApplicationTools.addPosting`(`add_posting`), `ScheduleTools.addSchedule`(`add_schedule`)
- 새로 만들기 (`com.janovel.domain.mcp.server`): `ExperienceTools.importExperiences`(`import_experiences`), `McpRequestKeys`(`String sha256(Object canonicalInput)`)
- 새로 만들기 (`com.janovel.domain.experience.app`): `ExperienceInbox` — `int receive(long userId, List<ExperienceFields> items)`(1,000개 한도, 중복 건너뛰기)
- 수정: `Applications.register`에 `mcpRequestKey`를 받는 경로를 더한다(웹 등록은 그대로). `ScheduleItems`에 "없을 때만 만들기"를 더한다.
- 수정: 내 경험 한도 500 → 1,000. `Experiences.LIMIT`, `ExperienceErrorCode.EXPERIENCE_LIMIT_EXCEEDED` 문구, `ExperienceController`의 `@ApiResponse` 설명, `backend/README.md`, `ExperienceControllerTests`의 한도 테스트 두 개(이름과 `fill` 수)
- 테스트: `backend/src/test/java/com/janovel/domain/mcp/server/McpWriteToolsTests.java`

**입력**
- `add_posting`은 `ApplicationRegistration`에서 `draftBody`를 뺀 형식이며 `sourceUrl`은 `http`·`https` 필수다. 도구 설명에 추출 규칙과 [등록 전 한 줄 확인 및 성공 안내](../../planning/05-local-agent-chat-review.md#내-ai에서-janovel-쓰기-mcp)를 적는다. 지원 건 id와 웹 주소 `{public-url}/#/applications/{id}`를 반환한다.
- `add_schedule`: `applicationId`(선택, 내 지원 건만), `kind`, `type`, `title`, `startDate`, `endDate`, `startTime`, `endTime`, `note`. 반복·색은 받지 않는다.
- `import_experiences`: `items` 1~100개, 칸은 `ExperienceFields`와 같다. 결과: 받은 수, 건너뛴 수, `{public-url}/#/experiences`에서 고르라는 안내.

- [x] 실패하는 테스트를 쓴다.
  - `같은 공고를 두 번 보내면 지원 건은 하나고 같은 id를 돌려준다`, `원문 링크가 없으면 sourceUrl 필드 오류를 돌려준다`
  - `같은 일정을 두 번 보내면 하나만 생기고 웹에서 고친 내용을 덮지 않는다`, `남의 applicationId로는 일정을 만들지 않는다`
  - `가져온 경험은 내 경험이 아니라 받은 경험에 들어간다`, `받은 경험이 1,000개를 넘으면 먼저 정리하라는 오류다`, `학력에 STAR 칸이 오면 그 항목만 오류로 알린다`
  - `도구 호출 로그에 경험 제목이 없다`(로그 캡처)
- [x] 구현하고 통과시킨다. `./gradlew test --tests '*McpWriteToolsTests'`
- [x] 커밋: `feat: MCP 공고 등록·일정 추가·경험 가져오기 도구`

## Task 5. 웹 API: 받은 경험, 연결된 AI

**파일**
- 새로 만들기: `com.janovel.domain.experience.api.ExperienceInboxController`
  - `GET /api/experience-inbox` → `List<ExperienceInboxView(id, fields…, createdAt)>`
  - `POST /api/experience-inbox/accept` `{ids}` → `ExperienceImportWrite.Result`. `clientId = inbox-{id}`로 내 경험에 넣고 받은 경험에서 지운다.
  - `DELETE /api/experience-inbox` `{ids}` → 204
- 새로 만들기: `com.janovel.domain.mcp.api.McpConnectionController`
  - `GET /api/mcp/connections` → `List<McpConnectionView(clientId, name, scopes, connectedAt)>`
  - `DELETE /api/mcp/connections/{clientId}` → 그 앱의 내 인가를 모두 지운다. 204
- 테스트: `ExperienceInboxControllerTests`, `McpConnectionControllerTests`

- [x] 실패하는 테스트를 쓴다: 저장하면 내 경험이 생기고 받은 경험에서 빠진다, 다시 저장해도 한 번만 생긴다, 남의 id는 0건이다, 연결 끊기 뒤 액세스 토큰으로 `/mcp`가 401이고 리프레시가 `invalid_grant`다, 다른 사용자의 연결은 목록에 없다.
- [x] 구현하고 통과시킨다. Swagger UI에서 새 경로와 오류 응답을 확인한다.
- [x] 커밋: `feat: 받은 경험과 연결된 AI API`

## Task 6. 레퍼런스 조사 (여기서 멈춘다)

- [x] 다음 화면의 레퍼런스를 조사해 `docs/design/`에 정리하고 사용자에게 보고한다. [화면별 조사와 배치안](../../design/2026-12-09-mcp-connection-references.md)
  - 연결 화면(OAuth 동의): 앱 이름·돌아갈 주소·작업 체크박스·연결/취소
  - 설정의 연결된 AI 목록과 연결 끊기
  - 내 경험의 받은 경험 알림과 미리보기(기존 `ExperiencePreviewRow` 재사용)
  - 경험 가져오기 안내: MCP 연결(서버 주소 복사, Claude·ChatGPT 등록 순서)을 먼저, 붙여넣기는 그 아래
- [x] **사용자 확인 전에는 Task 7~8의 프론트 코드를 쓰지 않는다.**

## Task 7. 연결 화면과 연결된 AI

**파일**
- 새로 만들기: `frontend/src/pages/McpConnect.jsx`, `frontend/src/mcp-api.js`(`fetchClient`, `approve`, `fetchConnections`, `disconnect`), `frontend/test/mcp-connect.test.js`
- 수정: `frontend/src/main.jsx`(`#/connect` 경로, 로그인 뒤 `sessionStorage`의 `continue`로 돌아오기), 설정 화면, `frontend/vite.config.js`(`/.well-known`·`/mcp` 프록시, 개발 서버 `allowedHosts`에 `.trycloudflare.com`)

- [x] 실패하는 테스트: 로그인하지 않았으면 `continue`를 남기고 로그인으로 보낸다, 작업을 하나도 고르지 않으면 연결 버튼이 꺼진다, 연결하면 서버가 준 주소로 이동한다, 연결 끊기 뒤 목록에서 사라진다.
- [x] 구현하고 `npm --prefix frontend test`, `npm --prefix frontend run build`
- [x] 커밋: `feat: MCP 연결 화면과 연결된 AI 설정`

## Task 8. 받은 경험과 MCP 안내

**파일**
- 수정: `frontend/src/pages/Experiences.jsx`, `frontend/src/components/ContextImport.jsx`, `frontend/src/components/ImportGuide.jsx`
- 새로 만들기: `frontend/src/use-experience-inbox.js`, `frontend/test/experience-inbox.test.js`

- [x] 실패하는 테스트: 받은 경험이 있으면 내 경험에 개수와 열기가 보인다, 고른 것만 저장하고 나머지 지우기를 누르면 목록이 빈다, 이미 내 경험에 있는 항목은 중복으로 표시하고 처음에 체크하지 않는다.
- [x] 구현하고 프론트 테스트·빌드를 돌린다.
- [x] 커밋: `feat: 받은 경험 미리보기와 MCP 연결 안내`

## Task 9. 로컬 실연결 점검과 문서

- [x] 터널로 5173을 열고 `janovel.mcp.public-url`을 터널 주소로 둔 백엔드를 띄운다. MCP Inspector로 등록 → 연결 화면 → 토큰 → 다섯 도구 호출 → 웹에서 결과 확인 → 연결 끊기 → 401까지 한 번 돈다. 끝나면 터널을 끈다.
- [x] 문서를 고친다.
  - `docs/planning/05-local-agent-chat-review.md`: MCP 절의 동작을 구현에 맞추고 A4·A5 상태. 받은 경험의 자동 삭제와 'AI가 추가함'은 계획 커밋 때 이미 걷어 냈다
  - `docs/planning/10-authentication-plan.md`: "MCP 인가 서버 — 이번 범위가 아니다"를 구현 결정(불투명 토큰, 동적 등록 허용 목록, 연결 화면 승인)으로 바꾼다
  - `docs/planning/01-product-plan.md`·`index.html`: 현재 구현, 개발 순서 3단계. 127행의 "남은 서버 전환은 지원 건·지원 건 문항·공고 확인 화면이다"를 현재 상태에 맞게 고친다
  - `backend/README.md`(MCP 설정·터널 실행), `frontend/README.md`
  - `docs/DECISION_LOG.md`
- [x] 키워드 `MCP`, `인가 서버`, `맥락 가져오기`, `offline_access`, `붙여넣기`로 `docs/`, README, `AGENTS.md`를 검색해 남은 옛 내용을 고친다.
- [x] 백엔드 전체·프론트 전체 테스트와 빌드를 돌린다.
- [x] 커밋: `docs: JaNovel MCP 구현 반영`

## Task 10. A4·A5 실제 연결 (사용자)

- [ ] 사용자가 터널 주소로 Claude 커넥터와 ChatGPT 개발자 모드에 JaNovel MCP를 등록하고 연결한다. ChatGPT의 실제 `redirect_uri`가 허용 목록과 다르면 관리 화면에서 정확한 콜백을 확인하고 해당 실행의 허용 목록에 반영한다.
- [ ] A4: 액세스 토큰 만료(1시간) 뒤 재로그인 없이 이어지는지 본다.
- [ ] A5: 공고 링크·일정 문장·"내 경력 가져가줘"를 보내고, 자소서 본문 읽기와 수정·삭제 요청이 거절되는지 본다. 결과는 [AI 실험 기록](../../planning/11-ai-experiments.md)에 남긴다.
