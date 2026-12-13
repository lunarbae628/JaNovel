# Google 로그인 구현 계획

> 당시 구현 계획의 기록이다. 웹 화면 주소는 [프론트 가이드](../../../frontend/README.md#화면-주소)를 따른다.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 미리보기 접근 키를 없애고, Google 로그인으로 사용자를 식별한다. JaNovel이 직접 발급한 JWT로 모든 `/api`를 보호한다.

**Architecture:**
- 백엔드는 Spring Security 필터 체인 두 개를 둔다.
  - OAuth 왕복 경로: 세션을 쓰는 `oauth2Login`.
  - 나머지 경로: 세션 없는 리소스 서버(JWT 검증).
- 로그인에 성공하면 리프레시 토큰을 HttpOnly 쿠키로 준다. 프론트는 `/api/auth/refresh`로 15분짜리 액세스 토큰을 받아 메모리에만 둔다.
- 프론트는 인증 상태가 정해진 뒤 작업공간을 고른다. 둘러보기와 계정별 작업공간을 나누고, 서버 동기화는 로그인한 동안에만 켠다.

**Tech Stack:** Spring Boot 4.2, Spring Security(OAuth2 Client, Resource Server, Nimbus JOSE), PostgreSQL·JdbcClient, Testcontainers, React 19·Vite, `node:test`, Playwright 점검 스크립트

**Spec:** `docs/planning/10-authentication-plan.md`

## Global Constraints

- **로그인과 토큰**
  - 로그인은 OAuth만 쓴다. 이번에는 Google(`registrationId=google`, scope `openid,profile,email`)만 붙인다.
  - 이메일·비밀번호, 가입 인증번호, 비밀번호 재설정은 만들지 않는다.
  - 액세스 토큰: RS256, 수명 15분. 클레임은 `sub`=사용자 ID, `iss`=`janovel`, `aud`=`janovel-api`, `iat`, `exp`, `jti`. 이메일과 이름은 넣지 않는다.
  - 리프레시 토큰: 임의 32바이트, 수명 30일. 쿠키 `janovel_refresh`는 HttpOnly, SameSite=Strict, Path=`/api/auth`이고, `local` 밖에서는 Secure다. 서버에는 SHA-256 해시만 저장하고, 쓸 때마다 새 토큰으로 바꾼다.
  - 토큰을 localStorage나 sessionStorage에 두지 않는다. sessionStorage에는 로그인 뒤 돌아올 화면 주소만 둔다.
- **경로와 오류**
  - 인증 실패는 `ErrorResponse` 형식의 `401`이고 `error`는 `AUTH_REQUIRED`, 메시지는 `로그인이 필요해요.`다.
  - 허용하지 않은 `Origin`은 `403`이고 `error`는 `ORIGIN_NOT_ALLOWED`다.
  - 다른 사용자의 자료는 지금처럼 `404`다.
  - 공개 경로는 이것뿐이다: `/oauth2/**`, `/login/oauth2/**`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `POST /api/auth/dev-login`(`local` 밖에서는 핸들러가 없어 404), `/swagger-ui.html`, `/swagger-ui/**`, `/v3/api-docs/**`, `/actuator/health`.
  - 개발용 로그인 경로는 `@Profile("local")` 빈에만 둔다.
- **스키마**
  - 배포 전이므로 `V1__initial_schema.sql`을 직접 고치고 `docs/planning/posting-reference-proposal.dbml`도 맞춘다.
  - 개발 DB 초기화는 사용자 동의를 받은 뒤에만 한다.
- **비밀값**
  - Google 비밀값은 `backend/.env`의 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`에서 읽는다. 저장소에 넣지 않는다.
  - 값이 없으면 `unset`으로 시작해서, Google 로그인만 실패하고 나머지는 동작한다.
- **로컬 주소와 작업공간**
  - 로컬 개발 주소는 `http://localhost:5173`이다. `janovel.auth.allowed-origins`의 기본값도 이 주소다.
  - 작업공간 저장 키는 둘러보기가 `janovel.frontend.v1`, 로그인 사용자가 `janovel.frontend.v1.account.<계정 UUID>`다.
- **용어와 문구**
  - 화면 문구는 최소로 둔다: `Google로 계속하기`, `둘러보기`, `개발 계정으로 로그인`(개발 서버에서만), `로그아웃`, `다시 로그인해 주세요.`, `Google 로그인에 실패했어요.`, `로그인하면 쓸 수 있어요.`
- **테스트와 커밋**
  - 백엔드 테스트에는 한국어 `@DisplayName`을 붙인다. 프론트 테스트 이름에는 의도를 적는다.
  - 커밋 메시지는 `<type>: <한국어 요약>` 형식이고 Co-Authored-By 줄은 넣지 않는다. 커밋은 사용자가 요청할 때만 한다(각 Task의 커밋 단계는 사용자 확인 뒤).

## Review Focus

1. **두 탭이 동시에 토큰을 갱신할 때.** 한 탭이 쿠키를 바꾼 직후 다른 탭이 옛 쿠키로 갱신하면, 그 탭이 로그아웃되면 안 된다. 갱신은 Web Locks로 차례대로 하고, 순서를 기다린 탭은 새 쿠키로 다시 시도해야 한다.
   - Task 4 테스트: `동시에 부른 갱신은 한 번에 하나씩 서버에 보낸다`
2. **계정을 바꿔 로그인할 때.** A로 로그아웃하고 B로 로그인하면, A 작업공간의 서버 연결 지원 건이 B 계정에 올라가면 안 된다.
   - Task 5 테스트: `사용자마다 다른 작업공간 키를 쓴다`, `둘러보기 작업공간에 서버 연결 지원 건이 있으면 예시 데이터로 다시 만든다`
3. **같은 Google 계정의 동시 첫 로그인.** 두 탭에서 동시에 처음 로그인해도 사용자가 둘이 되면 안 된다.
   - Task 3 테스트: `같은 sub로 동시에 처음 로그인해도 사용자는 하나다`
4. **글 저장 중 액세스 토큰 만료.** 작성 중인 글의 자동 저장이 `401`을 받으면 한 번 갱신하고 같은 요청을 다시 보내야 한다. 저장 실패로 보이면 안 된다.
   - Task 4 테스트: `401을 받으면 한 번 갱신하고 같은 요청을 다시 보낸다`
5. **이미 바뀐 리프레시 토큰을 다시 쓸 때.** 같은 토큰으로 두 번 갱신하면 두 번째는 `401`이다. 새로 받은 토큰은 계속 쓸 수 있어야 한다.
   - Task 1 테스트: `한 번 쓴 리프레시 토큰은 다시 쓸 수 없고 새 토큰은 쓸 수 있다`

---

## 파일 구조

**백엔드 (`backend/src/main/java/com/janovel/`)**

- `global/security/SecurityConfig.java`: 필터 체인 두 개, 공개 경로, 401 응답 진입점.
- `global/security/LoginUser.java`: 컨트롤러 파라미터 애너테이션. `@Parameter(hidden = true)`를 메타 애너테이션으로 단다.
- `global/security/LoginUserResolver.java`: JWT `sub`를 `long`으로 바꾼다. 사용자를 정하는 유일한 지점이다.
- `domain/auth/app/AuthProperties.java`: `janovel.auth.*` 설정 record.
  - `issuer` = `janovel`
  - `audience` = `janovel-api`
  - `accessTokenTtl` = `PT15M`
  - `refreshTokenTtl` = `P30D`
  - `allowedOrigins` = `[http://localhost:5173]`
  - `signingKey`: PKCS#8 PEM, 비어 있으면 시작할 때 생성하고 WARN 로그를 남긴다.
  - `secureCookie` = `true`, `local`에서는 `false`.
  - `frontendUrl` = `/`
- `domain/auth/app/AccessTokens.java`: `JwtEncoder`·`JwtDecoder` 빈과 `issue(long userId)`.
- `domain/auth/app/RefreshTokens.java`: 발급·교체·폐기. JdbcClient를 쓴다.
- `domain/auth/app/OAuthUsers.java`: 제공자 계정으로 사용자를 찾거나 만든다.
- `domain/auth/app/AuthCookies.java`: 리프레시 쿠키를 만들고 지운다.
- `domain/auth/api/AuthController.java`: `refresh`, `logout`. `Origin` 검사를 포함한다.
- `domain/auth/api/DevLoginController.java`: `@Profile("local")`.
- `domain/auth/app/OAuthLoginHandlers.java`: 로그인 성공·실패 핸들러.
- `domain/auth/dto/AuthSession.java`: `{accessToken, expiresIn, user: {id, accountId, name, email}}`.
- `domain/auth/exception/AuthErrorCode.java`: `AUTH_REQUIRED`, `ORIGIN_NOT_ALLOWED`.
- 삭제할 것:
  - `domain/user/app/PreviewUsers.java`와 그 테스트
  - `ApplicationErrorCode.APPLICATION_UNAUTHORIZED`
  - `EssayTemplateController`의 `InvalidAccessKeyException`
- 테스트 도우미: `backend/src/test/java/com/janovel/TestUsers.java`. 새 사용자를 만들고 `"Bearer " + JWT`를 돌려준다.

**프론트 (`frontend/src/`)**

- `auth.js`(새 파일): 메모리 토큰, 갱신 잠금, `authorizedFetch`, 로그인 시작·로그아웃·개발 로그인, 구독.
- `server-api.js`: 접근 키 대신 `authorizedFetch`를 쓴다.
- `essay-template.js`, `components/use-writing-chat.js`, `pages/Posting.jsx`: `authorizedFetch`를 쓴다.
- `storage.js`: 작업공간 키를 인자로 받는다. `emptyStore`, `guestStore` 규칙과 옛 접근 키 정리를 둔다.
- `main.jsx`:
  - 인증 상태를 정하는 `Root`를 둔다. `App`은 `user`를 받고 `key`로 작업공간을 바꾼다.
  - 동기화와 공통 자소서는 로그인한 동안에만 서버를 쓴다.
- `pages/Auth.jsx`: 로그인 화면 하나만 남긴다.
- `components/CareerLayout.jsx`: 이름 버튼과 로그아웃.
- `vite.config.js`: 프록시에 `/oauth2`, `/login/oauth2`를 더한다.

**문서**

- `docs/planning/10-authentication-plan.md`(구현 결과 반영)
- `docs/planning/01-product-plan.md`·`index.html`
- `frontend/README.md`, `backend/README.md`
- `docs/DECISION_LOG.md`

---

### Task 1: 토큰 발급과 저장

**Files:**
- Modify: `backend/build.gradle`: 이 Task에서는 `org.springframework.security:spring-security-oauth2-jose`(JWT 인코더·디코더)만 더한다. 보안 스타터를 넣으면 웹 보안 자동 구성이 켜져 기존 테스트가 401이 되므로 스타터는 Task 2에서 넣는다.
- Modify: `backend/src/main/resources/application.yaml`: `janovel.auth.*`와 Google 등록. `client-id: ${GOOGLE_CLIENT_ID:unset}`, `client-secret: ${GOOGLE_CLIENT_SECRET:unset}`, `scope: openid,profile,email`.
- Modify: `application-local.yaml`: `janovel.auth.secure-cookie: false`.
- Modify: `V1__initial_schema.sql`, `posting-reference-proposal.dbml`. `refresh_tokens` 테이블을 더한다.
  - `id` identity PK
  - `user_id bigint NOT NULL` FK → `users`, `ON DELETE CASCADE`
  - `token_hash varchar(64) UNIQUE NOT NULL`
  - `expires_at timestamptz NOT NULL`
  - `revoked_at timestamptz`
  - `created_at timestamptz NOT NULL DEFAULT now()`
  - 인덱스 `(user_id)`
- Create: `AuthProperties.java`, `AccessTokens.java`, `RefreshTokens.java`.
- Test:
  - `backend/src/test/java/com/janovel/domain/auth/AccessTokensTests.java`
  - `backend/src/test/java/com/janovel/domain/auth/RefreshTokensTests.java`
  - `InitialSchemaTests.java`에 테이블 제약 확인을 더한다.

**Interfaces:**
- Produces:
  - `AccessTokens.issue(long userId) -> IssuedAccessToken(String value, long expiresInSeconds)`
  - `JwtDecoder` 빈. `iss`와 `aud`를 검증한다.
  - `RefreshTokens.issue(long userId) -> String rawToken`
  - `RefreshTokens.rotate(String rawToken) -> Optional<Rotated(long userId, String newRawToken)>`
  - `RefreshTokens.revoke(String rawToken) -> void`
  - `AuthProperties` 빈

- [ ] **Step 1: 실패하는 테스트를 쓴다**
  - `AccessTokensTests`
    - `발급한 액세스 토큰은 디코더가 검증하고 sub에 사용자 ID를 담는다`
      - `decode(issue(42).value()).getSubject()`가 `"42"`
      - audience에 `janovel-api`
      - `expiresInSeconds == 900`
      - 클레임 키에 `email`, `name`이 없다
    - `다른 키로 서명한 토큰은 거부한다`
      - 별도 `NimbusJwtEncoder`로 만든 토큰을 decode하면 `JwtException`
  - `RefreshTokensTests`(Testcontainers, `@Transactional`)
    - `한 번 쓴 리프레시 토큰은 다시 쓸 수 없고 새 토큰은 쓸 수 있다`
      - `rotate(a)`는 present, `rotate(a)`를 다시 하면 empty, `rotate(new)`는 present
    - `만료된 토큰은 교체하지 않는다`
      - `expires_at`을 과거로 UPDATE한 뒤 `rotate`가 empty
    - `폐기한 토큰은 교체하지 않는다`
    - `DB에는 원문이 아니라 해시만 남는다`
      - `SELECT token_hash`가 원문과 다르고 길이가 64다
- [ ] **Step 2: 실패를 확인한다**
  - 실행: `cd backend && ./gradlew test --tests '*AccessTokensTests' --tests '*RefreshTokensTests'`
  - 기대 결과: 컴파일 실패(클래스 없음)
- [ ] **Step 3: 구현한다**
  - `rotate`는 `UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = :hash AND revoked_at IS NULL AND expires_at > now() RETURNING user_id` 한 문장으로 원자적으로 폐기한다. 성공했을 때만 새 토큰을 INSERT한다.
  - 원문은 `SecureRandom` 32바이트를 base64url로 만든다(패딩 없음).
  - `signingKey`가 비어 있으면 RSA 2048 키를 만들고 `log.warn("janovel.auth.signing-key가 없어 임시 서명 키를 만들었습니다. 재시작하면 액세스 토큰이 무효가 됩니다.")`를 남긴다.
  - 기획 문서의 키 문장을 "키가 없으면 시작할 때 만들고 경고를 남기며, 배포 설정에서는 키를 꼭 준다"로 고친다.
- [ ] **Step 4: 통과를 확인한다.** Step 2의 명령이 PASS여야 하고, `./gradlew test` 전체도 통과해야 한다. 아직 보안 필터가 없으므로 기존 테스트가 그대로 통과해야 한다. 401이 나면 웹 보안 자동 구성이 켜진 것이므로 의존성을 다시 확인한다.
- [ ] **Step 5: 커밋한다.** `feat: JWT 액세스 토큰과 리프레시 토큰 저장 추가`

### Task 2: 모든 API를 JWT로 보호하고 접근 키 제거

**Files:**
- Modify: `backend/build.gradle`
  - `spring-boot-starter-security`
  - `spring-boot-starter-security-oauth2-client`
  - `spring-boot-starter-security-oauth2-resource-server`
  - test: `spring-boot-starter-security-test`
  - Boot 4에서 이름이 다르면 `./gradlew dependencies`로 확인하고 결과를 커밋 메시지에 적는다.
- Create: `global/security/SecurityConfig.java`, `LoginUser.java`, `LoginUserResolver.java`(WebMvcConfigurer로 등록), `domain/auth/exception/AuthErrorCode.java`
- Modify: 접근 키를 쓰던 컨트롤러 5개
  - `ApplicationController`, `ApplicationQuestionController`, `WritingHistoryController`, `EssayTemplateController`, `WritingChatController`
  - `@RequestHeader authorization` + `previewUsers` → `@LoginUser long userId`
  - `PostingImportController`·`SharedPostingQuestionsController`는 코드를 바꾸지 않고 보안 설정으로 막는다.
- Modify: `EssayTemplateService.find(long userId)`, `replace(long userId, List<Item>)`. 이메일로 사용자를 만들던 SQL을 지운다.
- Modify: `OpenApiConfig`. `previewKey` 정의를 `bearerJwt`(HTTP bearer, `bearerFormat = "JWT"`)로 바꾸고, 모든 401 설명을 `` `AUTH_REQUIRED`: 로그인 필요 또는 토큰 만료``로 바꾼다.
- Delete: `PreviewUsers.java`, `PreviewUsersTests.java`, `APPLICATION_UNAUTHORIZED`, `InvalidAccessKeyException`
- Create: `backend/src/test/java/com/janovel/TestUsers.java`
- Modify: `Bearer`를 쓰는 테스트 11개. `newKey()` → `testUsers.bearer()`.
- Test: `backend/src/test/java/com/janovel/global/security/SecurityConfigTests.java`

**Interfaces:**
- Consumes: Task 1의 `AccessTokens.issue`, `JwtDecoder`
- Produces:
  - `@LoginUser long userId`(컨트롤러 파라미터)
  - `TestUsers.bearer() -> String`: 매번 새 사용자를 만들고 `"Bearer " + token`을 돌려준다.
  - `TestUsers.bearerFor(long userId) -> String`
  - `SecurityConfig`의 공개 경로 목록(Global Constraints 그대로)

- [x] **Step 1: 실패하는 테스트를 쓴다.** `SecurityConfigTests`(MockMvc)
  - `토큰 없이 지원 건 목록을 읽으면 401 AUTH_REQUIRED다`
    - `GET /api/applications`가 401
    - `$.error == "AUTH_REQUIRED"`, `$.message == "로그인이 필요해요."`
  - `모델을 부르는 API도 로그인 없이 401이다`
    - `POST /api/postings/import`, `POST /api/me/writing-chat`, `POST /api/postings/shared-questions/lookup`이 모두 401
  - `옛 접근 키 형식은 거부한다`
    - `Authorization: Bearer <소문자 hex 64자>`로 보내면 401
  - `다른 사용자의 지원 건은 404다`
    - A가 등록한 지원 건을 B의 토큰으로 `GET /api/applications/{id}`하면 404
  - `Swagger와 상태 확인은 로그인 없이 열린다`
    - `/v3/api-docs` 200, `/actuator/health` 200
- [x] **Step 2: 실패를 확인한다**
  - 실행: `./gradlew test --tests '*SecurityConfigTests'`
  - 기대 결과: FAIL(현재 401 코드가 `APPLICATION_UNAUTHORIZED`이거나 공고 API가 열려 있음)
- [x] **Step 3: 구현한다**
  - API 체인은 `STATELESS`, `csrf.disable()`, `oauth2ResourceServer(jwt)`를 쓴다.
  - `authenticationEntryPoint`는 `ErrorResponse.from(AuthErrorCode.AUTH_REQUIRED)`를 JSON으로 쓴다.
  - `RequestSizeLimitFilter`가 인증보다 먼저 413을 내는 기존 동작은 유지한다. 순서가 바뀌면 `RequestSizeLimitFilterTests`가 알려 준다.
- [x] **Step 4: 기존 테스트를 옮긴다.** 테스트마다 `newKey()`/`"Bearer " + hex`를 `TestUsers` 호출로 바꾼다. 테스트 의도는 바꾸지 않는다.
  - 접근 키 형식 오류를 확인하던 테스트는 `옛 접근 키 형식은 거부한다` 하나로 합치고 지운다.
- [x] **Step 5: 통과를 확인한다**
  - 실행: `./gradlew test`
  - 기대 결과: 전체 PASS
  - 확인 결과: 기존 방식에서 새 인증 검사 6개 실패, 전환 후 백엔드 전체 181개 통과.
- [ ] **Step 6: Swagger를 확인한다.** MockMvc로 UI 경로와 OpenAPI의 JWT·401 정의를 검증했다. 개발 DB를 사용한 브라우저 확인은 로그인 통합 검증과 함께 한다. `./gradlew bootRun --args='--spring.profiles.active=local'`로 띄우고 `/swagger-ui.html`에서 자물쇠 표시가 `bearerJwt`이고 401 설명이 바뀌었는지 본다. 서버는 끈다.
- [ ] **Step 7: 커밋한다.** `feat: 모든 API를 JWT 로그인으로 보호하고 미리보기 접근 키 제거`

### Task 3: Google 로그인, 토큰 갱신·로그아웃, 개발용 로그인

**Files:**
- Create: `OAuthUsers.java`, `AuthCookies.java`, `OAuthLoginHandlers.java`, `AuthController.java`, `DevLoginController.java`, `AuthSession.java`
- Modify: `SecurityConfig.java`
  - 첫 체인: `securityMatcher("/oauth2/**", "/login/oauth2/**")`, `oauth2Login`, 세션 `IF_REQUIRED`
  - 성공·실패 핸들러를 연결한다.
- Test:
  - `domain/auth/OAuthUsersTests.java`
  - `domain/auth/api/AuthControllerTests.java`
  - `domain/auth/api/DevLoginControllerTests.java`

**Interfaces:**
- Consumes: Task 1의 `RefreshTokens`, `AccessTokens`; Task 2의 `SecurityConfig`
- Produces:
  - `OAuthUsers.findOrCreate(String provider, String subject, String email, String name) -> long userId`
  - `POST /api/auth/refresh`: 200 `AuthSession`과 새 쿠키, 또는 쿠키를 바꾸지 않고 401
  - `POST /api/auth/logout`: 204와 쿠키 삭제
  - `POST /api/auth/dev-login`(local): 200 `AuthSession`과 쿠키. 사용자는 `("dev", "local-dev", "dev@janovel.local", "개발 사용자")`.
  - 로그인 성공 시 임시 로그인 쿠키를 주고 `frontendUrl`로 302, 실패 시 `/#/login?error=oauth`로 302.

- [x] **Step 1: 실패하는 테스트를 쓴다**
  - `OAuthUsersTests`
    - `같은 sub로 두 번 로그인하면 같은 사용자다`
      - 두 번째 호출의 반환값이 같다
      - `users`·`oauth_accounts` 행이 각각 1개다
    - `처음 로그인하면 Google 이름을 쓰고 이름이 없으면 이메일 앞부분을 쓴다`
      - `name=null, email="kim@example.com"`이면 `kim`
    - `이미 있는 사용자의 이름과 이메일은 바꾸지 않는다`
    - `같은 sub로 동시에 처음 로그인해도 사용자는 하나다`
      - 트랜잭션 없는 테스트에서 스레드 두 개로 동시 호출
      - 반환값이 같고 행이 1개다
      - 테스트 끝에 행을 지운다
  - `AuthControllerTests`(MockMvc, `Origin: http://localhost:5173`)
    - `쿠키로 갱신하면 액세스 토큰과 새 쿠키를 준다`
      - `$.accessToken`이 있고 `$.expiresIn == 900`, `$.user.id`가 있다
      - `Set-Cookie`가 `janovel_refresh=`로 시작하고 `HttpOnly`, `SameSite=Strict`, `Path=/api/auth`를 담는다
      - 응답 토큰으로 `GET /api/applications`가 200
    - `쿠키 없이 갱신하면 쿠키 변경 없이 401이다`
      - `Set-Cookie`가 없다
    - `로그아웃한 쿠키로는 갱신할 수 없다`
      - logout 204 → refresh 401
    - `허용하지 않은 Origin의 갱신은 403이다`
      - `Origin: https://evil.example`이면 403 `ORIGIN_NOT_ALLOWED`
      - Origin 헤더가 없어도 403
    - `Google 로그인 성공 처리는 사용자를 만들고 쿠키와 함께 프론트로 보낸다`
      - 성공 핸들러를 `OidcUser`(sub·email·name)를 담은 `OAuth2AuthenticationToken`으로 직접 호출
      - 302 `Location: /`, `Set-Cookie` 있음
    - `Google 로그인 실패는 로그인 화면으로 돌려보낸다`
      - 실패 핸들러 302 `Location: /#/login?error=oauth`
  - `DevLoginControllerTests`
    - `기본 프로필에는 개발용 로그인이 없다`
      - `POST /api/auth/dev-login`이 404
    - 다른 클래스에 `@ActiveProfiles("local")`을 붙여 `local 프로필의 개발용 로그인은 개발 사용자로 쿠키를 준다`
      - 200, `$.user.email == "dev@janovel.local"`
      - 두 번 불러도 같은 `user.id`
- [x] **Step 2: 실패를 확인한다**
  - 실행: `./gradlew test --tests '*OAuthUsersTests' --tests '*AuthControllerTests' --tests '*DevLoginController*'`
  - 기대 결과: 컴파일 실패
- [x] **Step 3: 구현한다**
  - `findOrCreate`는 `INSERT ... ON CONFLICT (provider, provider_user_id) DO NOTHING` 경쟁을 처리하려고 다음 순서로 한다.
    1. 먼저 SELECT한다.
    2. 없으면 users INSERT 뒤 oauth INSERT를 한다.
    3. 충돌하면 트랜잭션을 롤백하고 다시 SELECT한다.
  - `users.email` 유일 충돌(다른 sub, 같은 이메일)은 실패 핸들러 경로로 보낸다. 계정 합치기는 하지 않는다.
  - 성공 핸들러는 세션을 무효화한 뒤 5분짜리 임시 로그인 쿠키를 준다. 갱신 요청이 임시 쿠키를 정식 리프레시 쿠키로 교체한다. 이전 탭의 갱신 응답은 임시 쿠키와 이름이 다르므로 새 로그인을 덮지 못한다.
  - `Origin` 검사는 `AuthController`와 `DevLoginController`가 같은 `AuthProperties.allowedOrigins`로 한다.
- [x] **Step 4: 통과를 확인한다.** 구현 전에는 OAuthUsers가 없어 컴파일이 실패했고, 구현 후 대상 테스트와 백엔드 전체 195개가 통과했다. 실제 Google 계정으로 로그인하는 확인은 프론트 연결 뒤에 한다.
- [ ] **Step 5: 커밋한다.** `feat: Google 로그인과 토큰 갱신·로그아웃·개발용 로그인 추가`

### Task 4: 프론트 인증 클라이언트

**Files:**
- Create: `frontend/src/auth.js`, `frontend/test/auth.test.js`
- Modify:
  - `server-api.js`: `serverRequest(profile)` → `serverRequest()`. 호출하는 곳 `submission-sync.js`, `use-server-sync.js`, `use-writing-sync.js`, `main.jsx`, `pages/Merge.jsx`에서 인자를 뺀다.
  - `essay-template.js`: `essayTemplateAccessKey`를 지우고 `requestEssayTemplate`가 `authorizedFetch`를 쓴다.
  - `components/use-writing-chat.js`, `pages/Posting.jsx`: `fetch`를 `authorizedFetch`로 바꾼다.
- 기존 테스트 중 `essayTemplateAccessKey`를 쓰는 것은 지우거나 바꾼다.

**Interfaces:**
- Produces:
  - `createAuth({fetch, withLock, now}) -> Auth`
    - `withLock(name, run)`의 기본값은 `navigator.locks?.request`가 있으면 그것, 없으면 바로 실행이다.
  - `Auth`의 메서드:
    - `refresh(): Promise<User|null>`
    - `authorizedFetch(path, init): Promise<Response>`
    - `logout(): Promise<void>`
    - `devLogin(): Promise<User>`
    - `startGoogleLogin(returnPath: string): void`
    - `takeReturnPath(): string|null`
    - `user(): User|null`
    - `subscribe(listener: (User|null) => void): () => void`
  - `User = {id: number, accountId: string, name: string, email: string}`
  - 기본 인스턴스: `export const auth = createAuth(...)`. `authorizedFetch`는 `auth.authorizedFetch` 바인딩으로도 export한다.
  - sessionStorage 키: `janovel.auth.return`

- [x] **Step 1: 실패하는 테스트를 쓴다.** `auth.test.js`. 가짜 `fetch`와 `now`를 주입한다.
  - `갱신에 성공하면 사용자를 돌려주고 이후 요청에 Bearer 토큰을 붙인다`
  - `만료 1분 전이면 요청 전에 먼저 갱신한다`
    - `now`를 발급 시각 + 14분 1초로 두면 refresh 호출이 2회
  - `401을 받으면 한 번 갱신하고 같은 요청을 다시 보낸다`
    - 같은 method, path, body로 2회 호출되고, 두 번째 토큰이 새 토큰
  - `다시 보낸 요청도 401이면 더 갱신하지 않고 로그아웃 상태로 알린다`
    - refresh 2회 이내, 구독자가 `null`을 받는다
  - `갱신이 401이면 null을 돌려주고 토큰을 지운다`
  - `동시에 부른 갱신은 한 번에 하나씩 서버에 보낸다`
    - 가짜 `withLock`이 직렬화를 기록하고, 동시에 진입한 refresh 요청 수가 최대 1이다
  - `로그아웃하면 서버에 알리고 구독자에게 null을 알린다`
  - `토큰은 localStorage와 sessionStorage에 남지 않는다`
    - 가짜 storage에 기록된 키가 `janovel.auth.return` 말고는 없다
- [x] **Step 2: 실패를 확인한다**
  - 실행: `cd frontend && node --test test/auth.test.js`
  - 기대 결과: FAIL(모듈 없음)
- [x] **Step 3: 구현한다.** `auth.js`를 만들고 호출하는 곳을 바꾼다.
  - `keepalive` 요청(`server-api.js`)에도 토큰을 붙인다. 화면을 닫을 때는 갱신을 기다리지 않고 현재 토큰으로 보낸다.
  - `Posting.jsx`는 401일 때 기존 오류 자리에 `로그인하면 쓸 수 있어요.`를 보인다.
- [x] **Step 4: 통과를 확인한다**
  - 실행: `npm --prefix frontend test && npm --prefix frontend run build`
  - 기대 결과: 전체 PASS, 빌드 성공
  - 같은 탭 안에서는 갱신 요청을 공유한다. 계정이 바뀌면 이전 작업공간에서 예약한 요청과 401 재시도를 차단한다.
- [ ] **Step 5: 커밋한다.** `feat: 프론트 인증 클라이언트와 토큰 붙인 서버 요청`

### Task 5: 로그인 상태에 따른 작업공간과 동기화

**Files:**
- Modify:
  - `frontend/src/storage.js`
  - `frontend/src/seed.js`(`emptyStore`)
  - `frontend/src/main.jsx`
  - `frontend/test/storage.test.js`
- Test: `frontend/test/storage.test.js`

**Interfaces:**
- Consumes: Task 4의 `auth`
- Produces:
  - `workspaceKey(accountId: string|null) -> string`
  - `loadStore(key: string, {userName?: string}) -> Store`
    - 둘러보기 키: 저장값이 없거나 깨졌거나 `server`가 있는 지원 건이 하나라도 있으면 `seedStore()`
    - 사용자 키: 저장값이 없거나 깨졌으면 `emptyStore(userName)`
  - `saveStore(key, data)`
  - `storeFromOtherTab(event, key)`
  - `forgetPreviewKeys(storage)`: `janovel.essay-template.access.`로 시작하는 키를 지운다.
  - `emptyStore(name) -> {version: 1, applications: [], preferences: {leftWidth: 240, rightWidth: 320}, profile: {name, email: ''}}`
- `main.jsx`
  - `Root`가 시작할 때 `forgetPreviewKeys` 다음 `auth.refresh()`를 부른다. 그동안 불러오는 화면을 보이고, 결과로 `<App key={workspaceKey(user?.accountId ?? null)} user={user}/>`를 그린다.
  - `auth.subscribe`로 로그아웃이나 만료를 받으면 `user=null`로 다시 그린다. 만료면 `#/login?expired=1`로 보낸다.
  - 로그인한 경우 `takeReturnPath()`가 있으면 그 화면으로 간다.
  - `App`에서 바뀌는 것:
    - `useServerSync({enabled: !!user})`
    - `rememberVersion`과 공통 자소서 서버 읽기·저장은 `user`가 있을 때만 한다.
    - 둘러보기의 공통 자소서는 서버를 부르지 않고 `[]`로 시작한다.
    - `store.profile.name`은 `user.name`이다.

- [x] **Step 1: 실패하는 테스트를 쓴다.** `storage.test.js`
  - `사용자마다 다른 작업공간 키를 쓴다`
    - `workspaceKey(null) === 'janovel.frontend.v1'`
    - `계정 UUID에 해당하는 `janovel.frontend.v1.account.<UUID>` 키를 쓴다`
    - `UUID가 다르면 숫자 사용자 ID가 같아도 저장 키가 다르다`
  - `둘러보기 작업공간에 서버 연결 지원 건이 있으면 예시 데이터로 다시 만든다`
  - `둘러보기 작업공간에 서버 연결이 없으면 그대로 읽는다`
  - `로그인 작업공간이 비어 있으면 예시 없이 빈 작업공간으로 시작한다`
    - 빈 저장소에서 `loadStore('janovel.frontend.v1.account.<UUID>', {userName: '김지원'})`의 `applications.length === 0`, `profile.name === '김지원'`
  - `다른 탭의 저장은 같은 작업공간 키일 때만 받는다`
  - `옛 미리보기 접근 키를 지운다`
- [x] **Step 2: 실패를 확인한다**
  - 실행: `cd frontend && node --test test/storage.test.js`
  - 기대 결과: FAIL
- [x] **Step 3: 구현한다.** `storage.js`, `seed.js`, `main.jsx`를 고친다.
- [x] **Step 4: 통과를 확인한다**
  - 실행: `npm --prefix frontend test && npm --prefix frontend run build`
  - 기대 결과: PASS
- [ ] **Step 5: 커밋한다.** `feat: 로그인 상태에 따라 작업공간과 서버 동기화 분리`

### Task 6: 로그인 화면, 로그아웃, 문서와 브라우저 확인

**Files:**
- Modify: `frontend/src/pages/Auth.jsx`, `frontend/src/pages/auth.css`
  - `login`만 남긴다. 구성은 `Google로 계속하기`, `둘러보기` 링크, 개발 서버일 때 `개발 계정으로 로그인`이다.
  - `error=oauth`이면 `Google 로그인에 실패했어요.`, `expired=1`이면 `다시 로그인해 주세요.`를 보인다.
- Modify: `main.jsx`. `authPages`는 `['login']`이고 `signup`·`signup-details`·`reset`은 `/login`으로 보낸다. `verifiedEmail` 상태를 지운다.
- Modify: `components/CareerLayout.jsx`
  - 로그인하면 이름 버튼을 누를 때 `로그아웃` 하나가 있는 메뉴를 연다.
  - 둘러보기에서는 지금처럼 `로그인` 링크를 보인다.
- Modify: `frontend/vite.config.js`. 프록시는 `{'/api': t, '/oauth2': t, '/login/oauth2': t}`(t = `http://127.0.0.1:8080`)이다.
- Modify (문서):
  - `frontend/README.md`: 주소 `localhost:5173`, 로그인·둘러보기, 브라우저 데이터 절.
  - `backend/README.md`: `.env`의 Google 값과 서명 키, 개발용 로그인, Google Cloud Console 리디렉션 URI.
  - `docs/planning/10-authentication-plan.md`: 현재 상태를 구현 결과로 바꾼다.
  - `01-product-plan.md`와 `index.html`: 현재 구현, 개발 순서 2단계의 인증 문장. 둘을 맞춘다.
  - `docs/DECISION_LOG.md`: 최신 항목 `Google 로그인과 JWT로 접근 키 교체`. 배경, 검토한 세 방식, 변경, 결과·제약(임시 서명 키, 같은 브라우저 다른 탭에도 로그아웃 전달, IndexedDB 첨부는 사용자별로 나누지 않음)을 적는다.
- Create: `_workspace/experience-selection-demo/check-auth.mjs`(Git 제외)

- [x] **Step 1: 화면을 고친다.** `Auth.jsx`, `main.jsx`, `CareerLayout.jsx`, `vite.config.js`
- [x] **Step 2: 테스트와 빌드를 돌린다**
  - 실행: `npm --prefix frontend test && npm --prefix frontend run build`
  - 기대 결과: PASS
- [x] **Step 3: 임시 테스트 DB로 검증한다.** `bootTestRun`으로 별도 PostgreSQL을 실행했다. 기존 개발 DB 초기화 없이 브라우저 검증이 가능했다.
- [x] **Step 4: 브라우저로 확인한다.** `check-auth.mjs`로 `http://localhost:5173`에서 다음을 확인한다.
  1. 처음 열면 둘러보기 예시 데이터가 보이고 `/api/applications` 요청이 없다.
  2. 로그인 화면에서 `개발 계정으로 로그인`을 누르면 빈 작업공간에 서버 목록이 동기화된다. 지원 건을 하나 등록하면 서버에 생긴다.
  3. 새로고침해도 로그인이 유지된다.
  4. 두 탭의 첫 요청에 고의로 유효하지 않은 JWT를 보내 백엔드의 401을 받는다. 갱신은 한 번에 한 탭에서 진행되고 두 탭 모두 재시도에서 200을 받는다.
  5. `로그아웃`하면 둘러보기 예시 데이터로 돌아간다. 다시 로그인하면 2에서 등록한 지원 건이 보인다.
  6. 브라우저에서 Web Locks를 껐을 때 갱신 요청 두 건이 겹쳐 4번이 실패하는 것을 확인했다.
  - 검증용 백엔드를 종료했고 기존 Vite는 계속 실행 중이다. 스크립트는 `_workspace`에 남겼다.
- [x] **Step 5: 문서를 고친다.** Files의 문서 목록대로 고친다. `index.html`과 `01-product-plan.md`의 해당 문장이 같은지 비교한다.
- [x] **Step 6: 전체 검증을 한다.** `cd backend && ./gradlew test`, `npm --prefix frontend test`, `npm --prefix frontend run build`
- [ ] **Step 7: 커밋한다.** `feat: Google 로그인 화면과 로그아웃, 인증 문서 정리`

## 사용자가 확인할 것 (구현 뒤)

- Google Cloud Console에서 OAuth 클라이언트를 만들고 `backend/.env`에 값을 넣는다. 그 뒤 실제 Google 로그인과 로그인 취소를 한 번 확인한다.
- 기존 개발 DB를 다시 쓸 때에는 Flyway V1 변경에 따른 데이터 초기화 여부를 먼저 결정한다.
