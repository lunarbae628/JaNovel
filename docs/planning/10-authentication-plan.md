# 인증과 계정 기획

2026-11-26 정리 · 2026-12-02 Google 로그인 설계 · 2026-12-20 수정 · 기기 인가와 Sign in with ChatGPT 신청 시점

현재 화면과 실행 방법은 [제품 기획](01-product-plan.md#현재-구현)과 [프론트 가이드](../../frontend/README.md#실행)를 본다.

## 왜 지금 하나

- 지원 건·일정·면접 준비와 경험을 로그인한 사용자별로 분리한다.
- 모델 호출 API를 로그인한 사용자만 쓰게 하는 것이 공개 전 보호 장치의 첫 단계다.
- JaNovel MCP 커넥터는 JaNovel 계정이 있어야 연결할 수 있다.

## 확정한 것

| 항목 | 결정 |
| --- | --- |
| 로그인 방식 | OAuth만 쓴다. 지금은 Google 하나다. 카카오·네이버 등은 같은 구조로 나중에 더한다. 이메일·비밀번호, 가입 인증번호, 비밀번호 재설정은 만들지 않는다. |
| 구현 방식 | Spring Security의 OAuth2 로그인으로 Google 계정을 확인하고, JaNovel이 직접 JWT를 발급한다. 웹 업무 API는 Spring Security 리소스 서버로 JWT를 검증한다. 외부 인증 서비스는 쓰지 않는다. |
| 웹 로그인 상태 유지 | 액세스 토큰(JWT, 15분)은 프론트 메모리에만 둔다. 리프레시 토큰(30일)은 HttpOnly 쿠키로 주고 쓸 때마다 새 토큰으로 바꾼다. 서버에는 해시만 저장한다. |
| 계정 식별 | 제공자와 제공자 사용자 ID(Google `sub`)로 찾는다. 이메일로 계정을 찾거나 합치지 않는다. 현재 이메일이 이미 다른 계정에 등록돼 있으면 새 로그인을 거절한다. 계정 연결은 제공자를 더할 때 정한다. |
| MCP 인가 서버 | Spring Security 인가 서버가 허용 목록의 콜백만 동적 등록하고, 웹에서 승인한 작업에 불투명 토큰을 발급한다. |

### 검토한 방식

1. **웹 로그인과 MCP 인가 분리(선택).** Google 계정 확인과 웹 JWT 발급을 유지하고, 외부 앱에는 같은 사용자 계정으로 별도의 MCP 권한을 부여한다.
2. **웹 로그인도 인가 서버로 통합.** 웹 로그인에 별도 클라이언트 등록·인가 코드 교환이 필요하다. MCP에서만 필요한 절차라 웹 로그인에는 적용하지 않는다.
3. **외부 인증 서비스(Auth0, Supabase Auth, Keycloak 직접 운영).** 로그인과 MCP용 OAuth를 대신하지만 계정이 외부에 있고, 무료 한도를 넘으면 비용이 들거나 서버를 하나 더 운영해야 한다. 개발 중 추가 지출을 피하는 조건과 맞지 않는다.

## 범위

**한다.**

- Google 로그인, 로그인 유지, 로그아웃.
- 로그인·갱신·로그아웃을 제외한 업무 API는 웹 JWT를 요구한다. 공고 가져오기, 문항 공유·제보, AI 채팅도 포함한다.
- 접근 키, `PreviewUsers`, `essay-template+…@janovel.invalid` 임시 사용자를 없앤다.
- 로그인 화면에는 Google 로그인과 개발 환경의 개발 계정 로그인을 둔다.

**하지 않는다.**

- 공고 가져오기의 공격성 요청 기준과 동시 처리 규칙은 [요청 제한과 동시 처리](13-request-limits.md)를 따른다. [개발 순서](01-product-plan.md#개발-순서와-완료-확인)
- 탈퇴와 데이터 삭제, 운영자 전용 로그인 절차, 다른 OAuth 제공자, 계정 연결.
- JWKS 공개 주소. 검증하는 서버가 하나라 공개 키를 직접 쓴다. MCP는 불투명 토큰을 DB로 검증하므로 JWKS가 필요 없다.

**하면 안 되는 것.**

- 배포 서버에 로그인을 건너뛰는 경로가 남는 것.
- 토큰이 localStorage·sessionStorage에 남는 것.
- 한 브라우저에서 다른 계정으로 바꿔 로그인했을 때 앞 계정의 브라우저 데이터가 새 계정에 올라가는 것.

## 설계

### 로그인 흐름

1. 로그인 화면의 **Google로 계속하기**는 돌아올 화면 주소를 sessionStorage에 적고 `/oauth2/authorization/google`로 이동한다. 로컬은 Vite 프록시로 두 경로를 처리한다. 운영에서는 `api.janovel.o-r.kr`에서 로그인을 시작하고 콜백을 받은 뒤 `janovel.o-r.kr`로 돌아온다.
2. Google에서 돌아오면(`/login/oauth2/code/google`) 서버가 `oauth_accounts`에서 `('google', sub)`를 찾는다. 없으면 `users`와 `oauth_accounts`를 한 트랜잭션에서 만든다. Google이 검증한 이메일을 쓰고, 이름은 Google `name`이며 비어 있으면 이메일 앞부분이다. 이미 있는 사용자의 이메일·이름은 바꾸지 않는다.
3. 서버가 5분짜리 임시 로그인 쿠키 `janovel_oauth`를 주고 프론트 `/`로 돌려보낸다. 로그인 취소나 실패는 `/login?error=oauth`로 보낸다.
4. 프론트가 시작할 때 `POST /api/auth/refresh`를 부른다. 임시 로그인 쿠키가 있으면 기존 쿠키에 우선해 정식 리프레시 쿠키로 교체한다. 성공하면 액세스 토큰과 사용자 정보를 메모리에 두고 sessionStorage에 적어 둔 화면으로 간다.

Google 콜백은 기존 리프레시 쿠키를 건드리지 않는다. 계정 전환과 토큰 갱신이 겹치면 프론트의 쿠키 갱신 잠금 안에서 새 계정을 적용한다. Google 요청은 PostgreSQL에 두고 API 호스트의 HttpOnly 쿠키로 브라우저를 확인한다. 운영 쿠키 `__Host-janovel_login`은 Secure, SameSite=Lax로 설정한다. 전체 기본 1,000개 브라우저가 각각 최근 4개 요청을 5분간 유지한다. 콜백의 브라우저와 `state`가 일치할 때 그 요청만 한 번 소비한다. API는 세션 없이 JWT를 검증한다.

### 웹 로그인 토큰

- **액세스 토큰.** RS256 JWT, 15분. `sub`에 사용자 ID, `iss`·`aud`·`iat`·`exp`·`jti`를 담는다. 이메일·이름은 넣지 않는다. 서명 키는 설정 파일이나 환경 변수로 받는다. `local` 프로필에서 키가 없으면 시작할 때 만들고, 서버를 재시작하면 액세스 토큰만 다시 받는다.
- **리프레시 토큰.** 임의 32바이트를 쿠키 `janovel_refresh`(HttpOnly, SameSite=Strict, 경로 `/api/auth`, `local` 밖에서는 Secure)로 준다. 서버는 SHA-256 해시, 사용자, 만료·폐기 시각을 `refresh_tokens`에 저장한다.
- **갱신.** `POST /api/auth/refresh`는 쿠키의 토큰이 유효하면 그 토큰을 폐기하고 새 토큰을 쿠키로 준다. 응답은 `{accessToken, expiresIn, user: {id, accountId, name, email, role}}`이다. 폐기·만료된 토큰이나 없는 토큰은 `401 AUTH_REQUIRED`가 되고 쿠키는 유지한다. 늦은 실패 응답이 다른 탭에서 받은 새 쿠키를 지울 수 있기 때문이다. 만료 행은 인덱스를 사용해 매분 최대 500개씩 삭제한다.
- **로그아웃.** `POST /api/auth/logout`은 쿠키의 토큰을 폐기하고 쿠키를 지운다. 같은 브라우저의 다른 탭에는 로그아웃 사실을 알려 화면과 메모리 토큰을 닫는다. 다른 기기의 로그인은 유지한다.
- **CSRF.** API는 `Authorization` 헤더로 인증하므로 CSRF 토큰을 쓰지 않는다. 쿠키로 동작하는 갱신·로그아웃은 SameSite=Strict 쿠키와 `Origin` 헤더 허용 목록으로 막는다. 로컬은 같은 출처를 쓴다. [운영 배포](../superpowers/specs/2026-12-13-janovel-deployment-design.md#주소-분리-전에-바꿀-부분)에서는 API가 `https://janovel.o-r.kr`에만 쿠키를 포함한 교차 출처 요청을 허용한다.

### 서버 구조

- 웹 업무 API와 MCP는 별도 인증 체인으로 보호한다. OAuth 진입·메타데이터·등록 경로, `/api/auth/refresh`, `/api/auth/logout`, 로컬 개발 로그인 경로, Swagger, `actuator/health`는 웹 JWT 없이 접근한다. 웹 업무 API 인증 실패는 기존 `ErrorResponse` 형식의 `401 AUTH_REQUIRED`다.
- 계정의 기본 역할은 `USER`다. 운영자 API는 `/api/admin/**`에 두고 Spring Security에서 해당 요청마다 DB의 계정 역할이 `ADMIN`인지 확인한다. 권한이 없으면 `403 AUTH_FORBIDDEN`이다. 이미 발급한 JWT를 쓰더라도 다음 요청부터 변경을 적용하기 위해 역할을 토큰에 넣지 않는다. 로그인·갱신 응답의 역할은 화면 표시에만 사용한다. AI 사용량의 `operator` 요금제와는 독립이다.
- 사용자별 자료를 다루는 컨트롤러는 검증된 JWT에서 사용자 ID를 꺼내는 공통 인자 해석기(`@LoginUser`)를 쓰고 서비스에 `userId`를 전달한다. 다른 사용자의 자료는 없는 것으로 처리한다. 받은 경험의 선택 저장과 삭제는 해당 번호를 무시한다.
- 필터 오류는 `ApiSecurityErrors`가, 컨트롤러 오류는 `GlobalExceptionHandler`가 공통 `ErrorResponse`를 만든다. Google 왕복에서 일반 로그인 실패는 화면으로 리디렉션하고, 로그인 대기 상한 초과는 `503 AUTH_BUSY`를 돌려준다.
- OpenAPI 보안 정의는 접근 키 대신 Bearer JWT로 바꾸고, 401 설명을 `AUTH_REQUIRED`로 고친다.
- 계정·토큰·역할을 변경할 때는 [마이그레이션 안내](../../backend/README.md#스키마와-패키지)에 따라 스키마와 [DBML](posting-reference-proposal.dbml)을 맞춘다.
- Google 클라이언트 ID와 비밀값은 백엔드 `.env`에서 읽고 저장소에 넣지 않는다.

### 개발용 로그인

`local` 프로필에서만 `POST /api/auth/dev-login`을 둔다. 고정된 개발 사용자로 로그인해 리프레시 쿠키를 준다. Google 클라이언트 없이 화면을 확인하고 Playwright 점검 스크립트를 돌리는 데 쓴다. 이 경로는 `@Profile("local")` 빈에만 있고, 기본 프로필에서 `404`인지 테스트한다. 로그인 화면에는 개발 서버(`import.meta.env.DEV`)일 때만 **개발 계정으로 로그인**을 보인다.

### 프론트

- **토큰 보관과 요청.** 액세스 토큰은 모듈 변수에만 둔다. `serverRequest`와 공통 자소서·AI 채팅 요청이 같은 함수로 토큰을 붙인다. 만료 1분 전이나 `401`을 받으면 한 번 갱신하고 다시 보낸다. 여러 탭이 동시에 갱신하면 먼저 바뀐 쿠키 때문에 나머지가 실패하므로, 갱신은 Web Locks(`janovel-auth-refresh`)로 한 번에 한 탭씩 한다. 갱신도 실패하면 로그아웃 상태로 바꾼다.
- **작업공간.** 계정이 확인된 뒤에만 `janovel.frontend.v1.account.<계정 UUID>`를 연다. 계정이 없으면 로그인 화면을 보이고, 연결 오류가 나면 다시 시도할 수 있게 한다. 미인증 상태에서 열려던 화면은 로그인 뒤에 연다.
- **로컬 주소.** 쿠키와 Google 리디렉션 주소가 호스트를 따지므로 기본 개발 주소로 `http://localhost:5173`을 쓴다.
- **로그인 화면.** Google 버튼과 개발 환경의 개발 계정 로그인을 표시한다. 이메일 가입 화면의 예전 주소에서도 로그인 화면을 보인다. 사용자 이름은 로그인 응답에서 받는다.
- **로그아웃.** 개인 설정의 계정 화면에서 로그아웃하면 메모리의 토큰을 지우고 로그인 화면을 표시한다.
- **접근 키 정리.** `essayTemplateAccessKey`와 브라우저에 남은 `janovel.essay-template.access.*` 키를 지운다.

## 검증

- **백엔드 MockMvc.** 토큰 없는 요청은 `401`이다. 다른 사용자 토큰으로 지원 건·작성 이력을 읽거나 고치면 `404`다. 모델 호출 API도 로그인 없이 `401`이다. 기존 컨트롤러 테스트는 접근 키 대신 JWT로 바꾼다.
- **토큰.** 갱신하면 새 쿠키를 주고 이전 토큰은 다시 못 쓴다. 로그아웃한 토큰과 만료 토큰은 `401`이다. 허용하지 않은 `Origin`의 갱신은 거부한다.
- **OAuth 콜백.** 같은 `sub`로 두 번 로그인하면 같은 사용자다. 처음 로그인하면 사용자와 제공자 계정을 하나씩 만든다. 개발용 로그인은 `local` 밖에서 `404`다.
- **프론트 `node:test`.** 토큰 만료 전 갱신, `401` 뒤 한 번만 재시도, 갱신 실패 시 로그아웃 상태, 사용자별 작업공간 키를 확인한다.
- **브라우저.** 개발용 로그인으로 로그인·새로고침 유지·두 탭 동시 갱신·로그아웃을 확인한다. Google 클라이언트를 등록한 뒤 실제 Google 로그인과 취소를 한 번 확인한다.

## 사용자가 할 일

Google Cloud Console에서 OAuth 클라이언트(웹 애플리케이션)를 만들고 승인된 리디렉션 URI에 `http://localhost:5173/login/oauth2/code/google`을 넣는다. 받은 클라이언트 ID와 비밀값을 `backend/.env`에 적는다. 이 단계 없이도 개발용 로그인으로 나머지를 확인할 수 있다.

## JaNovel MCP 커넥터

1. **발견과 등록.** `/mcp`의 401 응답은 `WWW-Authenticate`로 보호 리소스 메타데이터 위치를 알린다. `POST /oauth2/register`는 인증 없이 IP별 한 시간에 20회까지 받는다. 모든 콜백이 허용 목록과 정확히 일치해야 한다. HTTPS 인가 서버는 [발급자 식별](https://developers.openai.com/plugins/build/auth#protect-callbacks-with-issuer-identification)을 지원해 ChatGPT가 고정 콜백을 선택할 수 있게 한다. 보호 리소스와 인가 서버가 알리는 발급자 주소를 일치시키고 성공·오류 콜백 모두에 같은 주소를 `iss`로 돌려준다. [주소와 기본값](../../backend/README.md#janovel-mcp)
2. **승인.** `/oauth2/authorize`에서 프론트의 `/connect`로 이동한다. 로그인 전이면 탭에 복귀 경로만 보관한다. 웹 JWT로 앱과 콜백을 확인한 뒤 사용자가 선택한 작업을 `POST /api/mcp/approvals`에 보낸다. 대기 승인은 PostgreSQL에 저장하고 5분간 전용 브라우저 쿠키와 연결한다. 계정과 앱별로 승인 소비와 코드 발급, 연결 해제의 순서를 보장한다. 앱에서는 승인 쿠키를 받는 동안 로그아웃이 기다린다. 사용자·앱·콜백·state·PKCE(S256)·범위가 일치할 때 한 번만 소비한다.
3. **발급과 갱신.** `/oauth2/token`은 인가 코드와 PKCE 검증값을 확인한다. MCP 액세스 토큰은 1시간 유효하다. 최초 승인에 `offline_access`가 있으면 공개 클라이언트에도 30일짜리 리프레시 토큰을 발급한다. 갱신마다 인가 행을 잠그고 토큰을 교체한다. 이번 액세스 토큰의 범위를 줄여도 최초 승인 범위를 넘을 수 없다.
4. **사용과 해제.** 웹 JWT와 MCP 토큰은 서로의 API에서 401이다. MCP 요청마다 JDBC 인가 저장소에서 유효성을 확인한다. 연결된 AI에는 유효한 토큰이 있는 앱별로 허용한 작업과 최초 연결일을 보여 준다. 연결을 끊으면 같은 계정과 앱에 대해 다른 브라우저에서 코드 발급을 기다리는 승인도 취소하고 인가를 모두 삭제한다. 코드 발급이 진행 중이면 저장을 마친 뒤 삭제한다. 다음 호출은 401, 갱신은 `invalid_grant`다. [도구와 범위](05-local-agent-chat-review.md#내-ai에서-janovel-쓰기-mcp)

## 내 PC의 Codex 기기 인가

1. 고정 공개 클라이언트 `janovel-connect`가 `POST /oauth2/device_authorization`으로 `device.chat offline_access`를 요청한다. 브라우저에 열 주소는 `/device?user_code=XXXX-XXXX`이며 교환용 기기 코드는 PC에만 둔다.
2. 웹에서 로그인한 사용자는 `GET /api/device/approvals/{userCode}`로 기기를 확인한 뒤 `POST /api/device/approvals`로 직접 승인한다. 코드는 10분 안에 한 번만 쓴다. 같은 계정에서 Codex를 다시 승인하면 이전 인가와 대기 요청을 지운다.
3. 연결 프로그램은 `/oauth2/token`에서 기기 인가 방식으로 액세스 토큰(1시간)과 갱신 토큰(30일)을 받아 갱신할 때마다 교체한다. 기기 토큰은 요청 수신·답 전송에만 쓰고 승인·목록·해제에는 웹 JWT를 쓴다. MCP 토큰과는 호환되지 않는다.
4. 사용자는 `GET /api/device/connections`로 기기를 보고 `DELETE /api/device/connections/codex`로 등록을 끊는다. Codex 자체의 로그인 정보는 PC에만 둔다. [현재 구현](01-product-plan.md#현재-구현) · [실행 안내](../../connect/README.md)

## 나중에 할 일

- **Sign in with ChatGPT.** 선정된 상업 파트너 대상의 제한 시범이라 대기 명단에 신청하고 승인을 기다린다. Codex 기기 연결도 이 승인을 받은 뒤 공개한다. 쓰게 되면 유일한 로그인으로 삼지 않고 서비스 계정에 연결한다. 계정 식별은 이메일이 아니라 발급자, client ID, `sub`로 한다.
- **다른 제공자.** 카카오처럼 이메일을 주지 않을 수 있는 제공자를 더하면 `users.email`의 필수 조건을 다시 본다.
- **공개 전 점검.** 탈퇴와 자소서 본문을 포함한 데이터 삭제, 사용자 데이터 내보내기, HTTPS, 백업·복구, 리프레시 토큰 재사용 감지를 확인한다.
