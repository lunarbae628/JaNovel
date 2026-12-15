# JaNovel 홈서버 배포와 클라우드 이전 계획

작성일 2026-12-13 · 수정일 2026-12-16 · v0.6 · Cloudflare Pages와 홈서버 API 분리

[제품 기획](../../planning/01-product-plan.md) · [백엔드 실행 가이드](../../../backend/README.md) · [인증 설계](../../planning/10-authentication-plan.md) · [파일 저장소](../../planning/14-schedule-interview-sync.md#3-파일-저장소와-녹음)

## 1. 어디까지 보장할 것인가

프론트는 Cloudflare Pages에 배포하고 백엔드와 PostgreSQL은 홈서버에서 시작한다. 녹음과 공고 이미지는 Cloudflare R2 Standard를 먼저 시험한다. 첫 운영 로그인과 갱신을 확인한 뒤 이메일이 검증된 Google 계정으로 가입을 받는다. 아래의 운영 방식과 수치는 제안이며 실제 훈련 결과와 구분한다.

| 상황 | 목표 | 지키는 방법 |
|---|---|---|
| 일반 앱 배포 | 작성 중인 글의 저장, 로그인, 파일 업로드, 공고 추출과 AI 응답이 배포 때문에 끊기지 않는다. | 새 버전을 검사한 뒤 요청을 넘기고 이전 버전이 맡은 일은 끝까지 기다린다. |
| 잘못된 릴리스 | 전환 후 10분의 관찰 기간 중 결함을 확인하면 5분 내 복귀를 목표로 한다. | 직전 앱과 정적 파일을 유지하고 두 버전이 같은 DB에서 읽고 쓸 수 있게 한다. |
| 디스크·전원·회선 장애 | 데이터 손실과 중단 시간을 따로 관리한다. | 호스트 밖의 백업과 빈 서버에서의 복구 훈련이 필요하다. 한 대의 Blue/Green은 정전 시 함께 멈춘다. |
| 클라우드 이전 | 확정된 쓰기 손실 0건, 쓰기 중단 목표 10분 이내 | 리허설에서 측정한 뒤 한 곳만 쓰기를 허용한다. 시간이 부족하면 미리 복제한다. 목표에 못 미치면 실제 전환을 보류한다. |

**추천 방식.** 한 컨테이너를 교체하면 운영은 단순하지만 배포 순간 저장 요청을 받을 곳이 없다. 두 호스트에 상시 분산하면 장비 장애에도 대응할 수 있지만 DB와 진입점까지 이중화해야 한다. 우선 평소에는 앱 한 개를 운영하고 배포 때만 두 버전을 겹친다. 호스트 장애까지 연속 서비스가 필요해지면 다중 장애 영역의 앱과 관리형 고가용 PostgreSQL을 함께 검토한다.

**예시.** 오후 2시 59분에 A 탭에서 고친 글을 서버가 저장했다고 응답했고 3시에 앱을 교체한다면 그 글은 그대로 있어야 한다. B 탭이 이전 저장 번호로 덮어쓰면 409 충돌을 알리고 B의 문장도 남긴다. 같은 시각에 서버 디스크를 잃었다면 [백업 목표](#5-백업과-복원)를 적용한다. 아직 서버에 도착하지 않은 문장은 [브라우저 복구 절차](../../planning/12-writing-history-api.md)로 보호한다.

## 2. 옮길 때 유지할 경계

```text
브라우저 ── janovel.o-r.kr ── Cloudflare Pages (React)

브라우저 · Google · MCP 클라이언트
        │ https://api.janovel.o-r.kr
공용 gateway-nginx + Certbot ─── 기존 Docsa · DevChat 경로 유지
        │ janovel_proxy_net
janovel-proxy (전용 Nginx, API 슬롯 전환)
        │ janovel_app_net
        ├── janovel-api-blue    ─┐
        └── janovel-api-green   ─┴── PostgreSQL 한 곳 (전용 비공개 네트워크)
                  │
                  ├── 비공개 R2 버킷 ── 5분 서명 주소로 브라우저가 직접 조회
                  └── Google · OpenAI · 공개 공고 사이트

별도 백업 작업 ── DB 사본 + R2 객체 + 검증 목록 ── 암호화한 외부 백업
```

- 내도메인.한국의 `janovel.o-r.kr` 관리 화면에서 A 레코드의 호스트는 `api`, 값은 홈서버 공인 IPv4로 둔다. 프론트는 [Pages에 사용자 지정 도메인을 먼저 추가](https://developers.cloudflare.com/pages/configuration/custom-domains/)한 뒤 호스트를 비운 CNAME에 JaNovel 프로젝트가 발급받은 실제 `*.pages.dev` 주소를 넣는다. 같은 이름에 A와 CNAME을 함께 두지 않는다. 프론트 TLS는 Pages, API TLS는 공용 게이트웨이가 맡는다.
- 공용 게이트웨이는 JaNovel의 고정 API 진입점만 안다. 앱을 바꿀 때마다 공용 Nginx를 다시 읽거나 DevChat의 활성 설정을 바꾸지 않는다. 전용 Nginx 한 단계를 더 운영하는 비용으로 다른 두 서비스와 배포 권한을 분리한다.
- JaNovel 전용 Compose와 파일은 `/srv/janovel` 아래에 둔다. 호스트에는 DB, 관리 포트, Docker 소켓, 개발 서버를 공개하지 않는다. 공용 게이트웨이는 JaNovel의 DB 네트워크에 가입하지 않는다. 앱의 외부 통신은 별도 경로로 제한한다.
- 백엔드는 Java 21과 Playwright 버전에 맞는 Chromium을 묶은 OCI 이미지다. 프론트는 `frontend/`에서 빌드한 `dist/`를 Pages에 배포한다. 릴리스 목록에는 프론트 배포 ID와 백엔드 이미지 다이제스트, 각 커밋과 호환 범위를 기록한다. 클라우드 이전 때는 프론트와 API 주소를 유지하고 백엔드 이미지를 재사용한다.
- PostgreSQL은 이전 대상에서도 지원하는 같은 메이저 버전으로 고정한다. 서버의 영속 데이터는 DB와 R2에 둔다. 백엔드의 로컬 파일은 임시 작업물로 한정한다. 환경별로 바꿀 값은 DB 접속 정보, 저장소 주소·버킷·리전, 비밀값의 공급 경로와 신뢰할 프록시 범위다.
- 프론트 주소를 `F=https://janovel.o-r.kr`, API 주소를 `A=https://api.janovel.o-r.kr`로 둔다. 허용 Origin은 `F`, 프론트 복귀는 `F/`, 로그인 시작은 `A/oauth2/authorization/google`, [Google 콜백](https://developers.google.com/identity/protocols/oauth2/web-server)은 `A/login/oauth2/code/google`이다. MCP 발급자는 `A`, 연결 주소는 `A/mcp`다.

### 주소 분리 전에 바꿀 부분

- [인증 요청](../../../frontend/src/auth.js)은 검증한 API 상대 경로에 고정된 API 주소만 붙인다. 로컬에서는 기존 Vite 프록시를 유지한다. 갱신·로그아웃과 MCP 승인 등 쿠키가 필요한 요청에 [credentials 옵션](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch#including_credentials)을 `include`로 지정한다. 쿠키는 API 호스트에만 두고 프론트 빌드에는 공개 주소만 넣는다.
- [Spring Security의 CORS 처리](https://docs.spring.io/spring-security/reference/servlet/integrations/cors.html)는 인증 전 사전 요청을 처리하고 프론트의 정확한 출처만 허용한다. `/api/` 아래 필요한 메서드와 `Authorization`, `Content-Type`, `If-Match`를 허용한다. [버전 저장](../../../frontend/src/server-api.js)과 공고 조회에 필요한 `ETag`, `Retry-After`, `X-Posting-Reused`를 노출한다. Pages 미리보기와 다른 무료 하위 도메인은 운영 허용 목록에 넣지 않는다.
- MCP 안내의 메타데이터 조회는 API 호스트에서 읽고 해당 GET의 CORS도 허용한다. [연결 화면](../../../frontend/src/pages/McpConnect.jsx)은 인가 요청이 API의 `/oauth2/authorize`로만 향하는지 검사한다. [공고](../../../backend/src/main/java/com/janovel/domain/mcp/server/ApplicationTools.java)와 [받은 경험](../../../backend/src/main/java/com/janovel/domain/mcp/server/ExperienceTools.java)의 도구 결과에 넣는 화면 링크는 프론트 주소로 만든다.

## 3. 외부에 열기 전 보안 조건

### 네트워크와 접근 권한

1. 공용 게이트웨이의 운영 기준 커밋과 로컬 변경을 먼저 대조한다. `home-gateway`의 Compose, Nginx 설정, 인증서 갱신·만료 확인과 계약 테스트에 JaNovel 호스트만 추가한다. 기존 80의 ACME 검증 경로로 인증서를 먼저 발급한다. 네트워크 연결을 영구 설정에도 반영하고 공용 프록시 재생성이 필요하면 최초 연결을 별도 작업 시간에 한다. 두 서비스의 기존 HTTPS 응답과 헬스가 달라지면 직전 설정을 복원하고 전환을 중지한다. 공용 설정 반영은 기존 서비스 배포와 인증서 갱신이 겹치지 않게 조율한다.
2. 공용 진입점에서 허용한 Host만 받는다. 외부가 보낸 `Forwarded`와 `X-Forwarded-*`를 지우고 실제 요청의 주소·호스트·HTTPS 여부로 다시 설정한다. 전용 Nginx는 신뢰한 첫 프록시의 값만 전달한다. Spring이 보는 클라이언트 IP와 Google 리디렉션이 맞는지 검사한다. [Spring 프록시 설정](https://docs.spring.io/spring-security/reference/servlet/appendix/proxy-server.html)
3. API 호스트에서 `/api/`, `/oauth2/authorization/google`, `/login/oauth2/code/google`를 백엔드로 전달한다. MCP는 검증 기간에 필요한 `/mcp`, `/oauth2/{register,authorize,token}`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource/mcp`, `/api/mcp/`만 별도로 허용한다. ACME와 경로를 분리한다. 꺼 둔 API는 SPA 첫 화면으로 넘기지 않는다. MCP 일반 공개는 [A4·A5 검증](../../planning/05-local-agent-chat-review.md#실험-목록) 뒤에 한다.
4. `prod`에서는 `local`·`test` 혼용, 개발 로그인·시드, Swagger와 외부 Actuator 접근을 차단한다. HTTPS 전용 쿠키, 허용 출처와 운영용 RSA 서명 키를 검사한다. 사용자 생성과 토큰 발급 전에 Google이 이메일을 검증했는지 확인한다. 계정 간 자료 접근을 차단한다. 내보내기·탈퇴·개인정보 삭제·토큰 재사용 대응과 개인정보 처리 안내를 별도로 검증한다.
5. 두 프록시 모두 업로드 경로는 요청 11 MiB를 통과시키고 앱에서 파일당 10 MiB를 검사한다. 일반 요청은 기존 2 MiB 정책을 유지한다. 프록시 두 곳과 앱의 로그에 URL 쿼리, Referer, 인증 헤더·쿠키, 서명 주소, 자소서·녹음·공고 본문을 남기지 않는다. 가짜 인가 코드로 로그 미노출을 검사한다.

### 격리와 공급망

- DB 실행 계정, Flyway 전용 계정, 백업 계정과 배포 계정을 분리한다. 운영용 Google·OpenAI·R2·DB 키와 서명 키는 Git·이미지·CI 출력에 넣지 않는다. 홈서버에서는 접근을 제한한 파일로 주입하고 클라우드에서는 비밀 관리 서비스로 교체한다. 키 유출 시 폐기·교체하고 기존 토큰의 유효 범위를 검사한다.
- R2에는 JaNovel 전용 비공개 버킷을 미리 만든다. 앱 키는 이 버킷의 필요한 작업만 허용한다. 공개 호스팅은 끈다. [기존 저장소 코드](../../../backend/src/main/java/com/janovel/global/storage/S3ObjectStorage.java)에서 시작 시 버킷 확인 실패가 경고로 끝날 수 있으므로 별도 시험 객체의 업로드·서명 조회·만료·삭제까지 검증한다. [R2 서명 주소](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)
- 공고 링크 수집은 외부 페이지를 실행한다. [Chromium 샌드박스](../../../backend/src/main/java/com/janovel/domain/application/client/PostingBrowserClient.java)와 공개 주소 검사를 유지하고 일반 사용자로 실행한다. 기본 권한을 줄이고 필요한 seccomp 규칙만 검증한다. HTTP와 Chromium 모두 리디렉션·DNS 재조회 뒤에도 홈 LAN, 다른 컨테이너, 링크 로컬·클라우드 메타데이터에 접근하지 못하게 한다. 앱에 필요한 DB 연결과 수집 경로의 권한을 분리한다. 같은 컨테이너에서 격리가 부족하면 공개 전 수집 워커를 별도 네트워크로 분리한다. [Playwright](https://playwright.dev/java/docs/docker) · [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- CI는 보호된 릴리스 커밋을 테스트하고 취약점·비밀값을 검사한다. 외부 Action은 커밋 SHA로 고정하고 GHCR에 올린 이미지의 출처와 다이제스트를 확인한다. 운영 서버가 승인된 목록만 가져오는 방식을 우선한다. 배포 자격으로 임의의 셸이나 Compose 파일, 공용 게이트웨이 설정을 실행·변경할 수 없게 한다. [GitHub Actions 보안](https://docs.github.com/en/actions/reference/security/secure-use)
- AI는 [분당 제한과 요금제별 한도](../../planning/13-request-limits.md#요금제와-이벤트)에 더해 [서비스 일일 비용 상한](../../../backend/README.md#서비스-일일-예산)을 적용한다. V2 적용 후 두 슬롯 모두 비용 예약과 답변별 모델 기록을 지원하는 버전으로 교체하고 같은 `JANOVEL_AI_DAILY_BUDGET_USD`를 넣는다. 운영에서는 서버가 작업별 모델을 정하고 상한이 없으면 모델 전송을 막는다. 채팅, 공고 추출, 면접 키워드 추출은 전송 직전에 PostgreSQL에서 예상 최대 비용을 원자적으로 확보하고 실제 사용량으로 정산한다. 저장본 재사용은 제외하고 공동 추출은 한 번만 잡는다. 응답 유실 시 자동 재호출하지 않고 대조 전까지 예약액을 유지한다. 비용 한도에 도달해도 직접 작성·저장은 열어 둔다.

## 4. 무중단 전환이 가능한 조건

### 두 버전이 요청을 나눠 받는 순간

전환 직전과 직후의 요청은 서로 다른 JVM에 도착할 수 있다. PostgreSQL을 우선 활용한다. 배포를 위해 Redis를 새로 운영하거나 같은 브라우저를 한 버전에 고정하는 방식에는 의존하지 않는다.

| 사용자가 하는 일 | 전환에 영향을 주는 코드 | 배포 전에 통과할 조건 |
|---|---|---|
| 기존 탭에서 작성 중인 글을 저장하고 토큰을 갱신한다. | [AccessTokens](../../../backend/src/main/java/com/janovel/domain/auth/app/AccessTokens.java) · [RefreshTokens](../../../backend/src/main/java/com/janovel/domain/auth/app/RefreshTokens.java) | 두 버전의 서명 키·발급자·대상·쿠키가 같다. 갱신 토큰은 한 번만 소비된다. 저장 성공 후 최신 본문과 버전이 유지되고 다른 탭의 오래된 저장은 409다. |
| Blue에서 Google 로그인을 시작하고 Green에서 돌아온다. | [OAuthAuthorizationRequests](../../../backend/src/main/java/com/janovel/domain/auth/app/OAuthAuthorizationRequests.java) · [OAuthSessionConfig](../../../backend/src/main/java/com/janovel/global/security/OAuthSessionConfig.java) | JDBC 공유 세션과 1회성 요청 기록을 사용한다. 기존 브라우저와 state를 함께 검증하고 5분 만료, 세션당 최대 4개, 두 슬롯 합산 대기 세션 상한 1,000개와 중복 콜백 거절을 시험한다. |
| 한 탭에서 MCP를 승인하고 다른 탭에서 연결을 끊는다. | [McpPendingApprovals](../../../backend/src/main/java/com/janovel/domain/mcp/auth/McpPendingApprovals.java) · [McpApprovalValidator](../../../backend/src/main/java/com/janovel/domain/mcp/auth/McpApprovalValidator.java) · [연결 해제](../../../backend/src/main/java/com/janovel/domain/mcp/api/McpConnectionController.java) | 세션의 인증 문맥과 별개로 DB에 대기 승인을 둔다. 계정·앱 단위로 승인, 일회 소비와 코드 저장, 연결 해제를 직렬화한다. 세션 ID 회전·만료·PKCE·동의 범위를 보존한다. 어느 버전에서 해제하든 늦게 도착한 코드 발급과 갱신이 거절된다. |
| 공고 이미지를 올린 뒤 결과를 기다린다. | [PostingImportJobs](../../../backend/src/main/java/com/janovel/domain/application/app/PostingImportJobs.java) | 202 전에 작업 ID·소유자·상태를 DB에 남긴다. 원본은 담당 버전에서 처리하고 결과와 오류를 공유한다. 23초 처리 기한과 완료 후 2분 조회 기한을 유지한다. 새 버전에서 다른 계정은 404, 본인은 결과를 본다. 담당 프로세스가 사라지면 기한 뒤 재시도 가능한 실패로 끝낸다. |
| 공고 링크나 채팅을 재전송한다. | [PostingImports](../../../backend/src/main/java/com/janovel/domain/application/app/PostingImports.java) · [ChatSender](../../../backend/src/main/java/com/janovel/domain/chat/app/ChatSender.java) | 공고 키·규칙 버전·모델 또는 계정·대화·요청 ID별로 만료가 있는 실행권을 선점한다. 두 버전이 동시에 같은 모델 작업을 시작하지 않게 하고 재시도 시 기존 결과를 확인한다. 외부 호출 중 DB 트랜잭션을 열어 두지 않는다. 공급자 응답 유실 시 정확히 한 번의 과금은 보장할 수 없다. |
| 전환 중 요청이 몰리거나 파일을 교체한다. | [RequestRateLimiter](../../../backend/src/main/java/com/janovel/global/security/RequestRateLimiter.java) · [RegistrationRateLimitFilter](../../../backend/src/main/java/com/janovel/domain/mcp/auth/RegistrationRateLimitFilter.java) · [StoredFileCleanup](../../../backend/src/main/java/com/janovel/global/storage/StoredFileCleanup.java) | [기존 한도](../../planning/13-request-limits.md)와 MCP 등록 IP당 시간당 20회를 두 버전 합산으로 검증한다. 모델 동시 실행 수와 비용도 합산한다. 두 슬롯 합산 공고 모델 4건, 채팅 모델 4건을 유지한다. 예약 삭제는 한 작업자만 맡고 실패 시 재시도한다. 두 JVM이 각각 가진 잠금은 서로를 보호하지 못한다. |

[Spring Session JDBC](https://docs.spring.io/spring-session/reference/configuration/jdbc.html)를 쓸 때는 Tomcat 로컬 제한에 의존하지 않고 공유 저장소에서 대기 상한을 적용한다. 세션·작업 결과는 두 버전이 모두 읽을 수 있는 형식으로 저장한다. 세션 쿠키 이름·속성과 로그인 후 세션 ID 변경을 함께 시험한다. 대기 승인과 OAuth 요청 소비는 조건부 갱신으로 한 번만 성공하게 한다. 공유 상태를 도입하는 첫 전환에서 기존 메모리에만 남은 요청을 살릴 수 없으면 개인 시험 기간에 소진 후 전환한다. **공개 배포 전에는 이 표를 모두 통과한다.**

### 릴리스 절차

1. **사전 점검.** 서버 단위 배포 잠금을 잡는다. 활성 버전, 이전 릴리스, 처리 단계와 설정의 체크섬을 디스크에 원자적으로 기록한다. 백업이 목표보다 오래됐거나 두 버전을 함께 띄울 메모리·디스크·DB 연결 여유가 없으면 중지한다. Chromium 워커는 슬롯당 1개로 시작하고 JVM 외부 메모리도 포함해 제한한다. 부하 시험 중 Docsa·DevChat의 지연과 오류도 측정한다.
2. **DB부터 호환되게 확장.** 첫 배포 전에는 프로젝트 규칙대로 V1과 DBML을 맞춘다. 첫 배포한 V1부터 동결하고 V2 이후 파일을 추가한다. 전용 Flyway 작업이 한 번만 마이그레이션하고 앱은 검증만 한다. 예를 들어 열 이름 변경은 새 열 추가 → 두 열 쓰기 → 과거 데이터 분할 이관·대조 → 읽기 전환 → 이전 버전 복귀 기간 종료 뒤 별도 배포에서 옛 열 제거 순이다. 잠금 기한 초과 또는 구버전 쓰기 실패 시 중단한다. 호환 불가능한 DDL과 메이저 DB 업그레이드는 점검 창을 둔다.
3. **후보 검증.** 빈 슬롯에 새 이미지를 띄운다. Pages 미리보기는 격리된 시험 API와 연결한다. 내부 생존 검사는 프로세스, 준비 검사는 실제 서비스 포트·DB·스키마를 확인한다. 외부 AI 장애로 앱을 재시작하지 않는다. 별도 시험 계정으로 인증, 저장·읽기, 파일 왕복, JS 로딩을 확인한다. 실제 AI는 모의 응답으로 대체한다. 준비 검사가 연속 3회 성공해야 전환한다.
4. **요청 전환.** 양쪽이 바뀌면 기존 화면과 호환되는 백엔드부터 전환한다. 전용 Nginx의 API 슬롯 설정을 원자적으로 교체하고 `nginx -t`를 통과하면 reload한다. 외부에서 기존 화면의 로그인과 저장을 확인한 뒤 새 프론트를 Pages에 배포한다. 프론트 단독 변경은 백엔드 전환을 생략한다. 두 배포 ID를 릴리스 목록과 대조한다. 최근 24시간 동안 배포한 화면에 필요한 해시 파일을 새 배포물에 포함하고 API 계약도 유지한다.
5. **처리 중인 요청 마무리.** 이전 버전의 신규 유입이 끝나고 HTTP·백그라운드 작업 수가 모두 0인지 확인한다. AI 채팅 호출 제한 55초와 프론트 대기 65초를 고려해 프록시 읽기 90초, Spring 종료 대기 90초, 컨테이너 종료 유예 120초부터 시험한다. 단순 타이머로 처리 중인 작업을 죽이지 않는다. 전환 후 10분간 이전 버전을 대기시킨다. 관찰 중 이상이 생기면 복귀 확인까지 종료를 보류한다. 10분 뒤에도 잔여 작업이 있으면 두 버전을 유지한 채 경보를 낸다. [Nginx reload](https://nginx.org/en/docs/control.html) · [Spring 종료](https://docs.spring.io/spring-boot/reference/web/graceful-shutdown.html) · [준비 검사](https://docs.spring.io/spring-boot/reference/actuator/endpoints.html)
6. **실패 대응.** 전환 전 실패하면 현재 경로를 유지한다. 화면 문제는 [Pages의 직전 운영 배포](https://developers.cloudflare.com/pages/configuration/rollbacks/)로 복귀한다. API 문제는 이전 슬롯으로 복귀한다. 둘 다 바뀌었으면 이전 화면부터 복원하고 열린 탭의 저장 호환성을 확인한 뒤 API를 되돌린다. 로그인과 자동 저장을 외부에서 다시 검증한다. 이미 성공한 쓰기는 보존한다. 공통 DB 장애나 데이터 훼손이면 쓰기를 멈추고 복구 절차로 넘어간다. 스크립트 중단 시 기록과 실제 응답 버전을 대조한다. 일치하지 않으면 어느 슬롯도 정리하지 않는다.

**호환 기간.** 전환 10분 이후의 복귀에는 이전 이미지를 다시 기동할 시간이 필요하다. 5분 목표를 똑같이 적용하지 않는다. 옛 화면에 대한 저장 호환 기간은 교체 후 최소 24시간으로 제안한다. 그보다 오래 열린 탭은 화면 버전을 확인하고, 전송하지 못한 글을 보존한 뒤 새로고침을 안내한다. 충돌과 미저장 상태에서는 강제로 새로고침하지 않는다. 오래된 화면에서 입력한 글을 새 버전에서 확인할 수 있는지 시험한 후에만 구 API와 DB 열을 별도 릴리스에서 제거한다.

## 5. 백업과 복원

### 목표와 대상

RPO는 잃을 수 있는 최근 변경의 시간 범위다. RTO는 장애 발생부터 사용자가 다시 정상적으로 저장할 수 있을 때까지의 시간이다. 수치는 측정 전 목표로 둔다.

| 단계 | 목표 RPO | 실행 제안 | 목표 RTO |
|---|---|---|---|
| 개인 사용 | 1시간 | 30분마다 DB와 파일 복구 지점을 만들고 30분 안에 외부 저장까지 완료 | 4시간 |
| 다른 사용자에게 공개하기 전 | 15분 | 10분마다 시작해 5분 안에 외부 저장까지 완료 | 4시간 |

오후 3시에 디스크가 고장 났다면 개인 사용은 오후 2시, 공개 후에는 오후 2시 45분 이후의 복구 지점이 있어야 한다. 오후 7시까지 재개하는 예산에는 탐지·판단 15분, 대체 서버·키 준비 45분, 복원 120분, 검증·전환 60분을 배정한다. 긴급 VM을 쓸 수 없거나 회선·장비 조달이 늦으면 초과할 수 있다. R2 원본이 살아 있어도 DB에서 연결 정보를 잃은 녹음은 정상 복구로 세지 않는다.

- **원본과 사본.** 운영 DB와 운영 R2, 별도 계정의 비공개 백업 저장소, 매주 분리 보관하는 암호화 외장 사본을 둔다. 백업 저장소는 S3 호환 저장소에 [restic](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html)을 우선 시험한다. 운영 앱과 배포 계정은 백업에 접근하지 못하게 한다. 복호화 암호와 복구용 계정·MFA 복구 수단은 호스트 밖에서도 꺼낼 수 있도록 따로 보관한다. 외부 저장·요청과 대체 VM 비용은 별도로 계산한다.
- **보관.** 최근 48시간은 각 복구 지점을 남기고 이후에는 일별 30일치를 보관한다. 외장 사본은 4주치로 순환한다. 오래된 자료는 삭제 예정 목록을 먼저 검사한 후 정리한다. 백업 실패 중에는 마지막 정상본을 지우지 않는다. 개인 자료 삭제와 백업 보존 기간을 사용자에게 고지하고, 복구 시 다시 삭제할 기록은 복원 대상과 별도로 관리한다. 운영 버킷은 사용자 삭제가 가능해야 한다. [보관 기간 설정](https://restic.readthedocs.io/en/stable/060_forget.html)은 백업 전용 저장소에 적용한다.
- **위협별 한계.** 디스크 고장에 대한 목표와 백업 관리자 권한까지 동시에 탈취된 경우를 분리한다. 온라인 사본이 모두 손상되면 주간 외장 사본 기준 최대 7일을 잃을 수 있다. 공개 전에는 호스트 자격으로 과거 사본을 지울 수 없는 독립 보관소를 검증한다. 잠금은 별도 보존 사본에 적용한다. restic의 잠금 파일 해제와 정리 작업을 방해하지 않게 한다.

**삭제 후 장애.** 공개 전 제품 요건으로 계정 탈퇴와 사용자가 명시적으로 삭제한 지원 건·글·채팅·파일의 삭제 완료 기록을 별도로 보존하는 방안을 제안한다. 복구용 기록에는 본문 대신 변경되지 않는 계정 식별자, 대상 종류·식별자, 삭제 시각과 작업 ID만 남긴다. DB 삭제를 커밋한 뒤 호스트 밖의 독립 기록이 확인될 때 완료로 알린다. 외부 기록 실패 시 처리 중으로 남기고 중복 없이 재시도한다. 가장 오래된 사본까지 만료될 때까지 보관하고 복원한 데이터를 열기 전에 재적용한다. 이 절차가 없다면 마지막 백업 뒤에 지운 자료가 다시 나타날 수 있다.

### 한 복구 지점 만들기

1. 파일 정리 작업과 백업이 같은 [PostgreSQL 세션 잠금](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS)을 사용한다. 진행 중인 삭제가 끝난 뒤 백업이 잠금을 잡고, 일반 사용자의 새 저장과 삭제 요청은 계속 받는다. 백업이 파일을 확보하는 동안 물리 삭제만 미룬다. 전용 연결 종료 시 잠금이 풀려야 한다. 시간 초과나 연결 단절 시 해당 회차를 실패로 표시한다.
2. 잠금을 얻은 뒤 읽기 전용 반복 읽기 트랜잭션에서 `pg_export_snapshot()`으로 시점을 고정한다. 연결을 유지한 채 같은 스냅샷으로 `pg_dump -Fc --snapshot=…`과 파일 목록을 만든다. DB 버전, Flyway 이력, 릴리스 ID, 기준 시각도 함께 기록한다. [PostgreSQL 스냅샷 공유](https://www.postgresql.org/docs/current/functions-admin.html#FUNCTIONS-SNAPSHOT-SYNCHRONIZATION) · [pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html)
3. [저장 파일](../../../backend/src/main/java/com/janovel/global/storage/StoredFiles.java) 중 `status='ready'`이고 `delete_requested_at IS NULL`인 객체의 ID·키·소유자·크기·유형을 추출한다. 질문과 공고가 가리키는 파일이 목록에 있어야 한다. 동일 UUID의 객체는 덮어쓰지 않는다. 최초 복사 때 암호화한 캐시에 담고 크기와 SHA-256을 기록한다. 이후에는 기존 백업 목록과 대조해 재사용하고, 교체로 사라진 키는 새 복구 지점에서 제외한다. 캐시는 재구성할 수 있어야 하고 삭제된 파일을 계속 보관하지 않는다. 업로드 중이거나 삭제 예정인 행은 별도로 분류한다.
4. 필요한 파일을 확보하면 삭제 잠금을 풀고 덤프와 목록, 해당 파일을 하나의 암호화 백업으로 전송한다. 객체 누락, 덤프 오류, 전송 실패 또는 검증 불일치가 있으면 정상본으로 승격하지 않는다. 이전 정상본을 유지하고 재시도한다. 진행 중 파일이 교체되더라도 백업한 시점의 객체를 복원할 수 있어야 한다.
5. **가장 최근에 외부 저장과 검증을 완료한 백업의 원본 기준 시각**으로 지연을 계산한다. 작업 성공 메시지나 파일 생성 시각으로 대체하지 않는다. 회차 실패 즉시 별도 경로로 알리고 목표의 80%에서 경고, 초과 시 장애로 전환한다. 홈서버 전체가 꺼져도 감지하도록 외부에서 완료 신호를 감시한다.
6. 공개 목표를 덤프로 맞추기 어렵거나 부하가 커지면 공개 전에 PostgreSQL 기본 백업과 연속 WAL 보관으로 전환한다. 주 1회 전체·매일 차등 백업, WAL 외부 도착 지연 5분 이내를 시작점으로 시험한다. 파일 사본과 목록도 계속 확보하고 두 쪽 모두 복원 가능한 지점만 인정한다. WAL 누락·디스크 증가·복구 시점별 파일 참조를 시험한다. [시점 복구와 WAL](https://www.postgresql.org/docs/current/continuous-archiving.html)

### 장애 대응과 복구 훈련

- 배포 직후 앱 문제라면 먼저 이전 릴리스로 복귀한다. 특정 계정의 실수라면 별도 환경에 복원해 필요한 기록만 선별한다. 전체 DB를 과거로 되돌리는 작업은 광범위한 손실로 한정한다.
- 전체 복구 시 쓰기와 예약 삭제를 중지하고 장애 시점의 증거를 보존한다. 빈 DB와 새 비공개 버킷에서 복원한다. 운영 버킷 쓰기 권한과 외부 AI 호출은 차단한다. 정상인 R2 원본은 읽기 전용으로 대조할 수 있다. 스키마·시퀀스·참조 무결성·파일 해시와 소유자를 검사한다. 미완료 업로드와 삭제 대기 행을 분류한 뒤 정리 작업을 재개한다.
- 과거 백업에서 되살아난 계정·파일 삭제 요청을 다시 반영한다. 폐기했던 인증을 살리지 않도록 재해 복구에서는 웹 갱신 토큰, 세션, 대기 승인과 MCP 인가를 무효화하고 JWT 키를 교체한다. 사용자에게 재로그인과 MCP 재연결을 안내한다. 정상적인 앱 배포와 무손실 이전에서는 유효한 인증을 유지한다.
- 최초 실데이터 저장 전에는 가상 자료로 연습한다. 이후 매월과 백업 방식 변경 때 격리 환경에서 훈련한다. 한 계정의 작성 중인 글·스냅샷·제출본·일정·면접 답변·녹음·이미지를 확인하고 다른 계정 접근 차단과 새 저장까지 시험한다. 분기마다 외장 사본만으로 복구한다. 실제 손실 구간과 걸린 시간, 누락 수를 남긴다. [restic 무결성 검사](https://restic.readthedocs.io/en/stable/045_working_with_repos.html) · [보관 정책](https://restic.readthedocs.io/en/stable/060_forget.html)

## 6. 클라우드로 옮기는 순서

1. **이전 시점 정하기.** 두 슬롯을 함께 실행할 여유가 없거나, 정전·회선 장애가 반복되거나, 복구 훈련이 목표를 넘으면 이전을 앞당긴다. VM·관리형 PostgreSQL·디스크·공인 주소·네트워크·백업·로그의 월 비용을 합쳐 비교한다. 첫 목적지는 같은 Compose를 돌릴 Linux VM과 비공개 관리형 PostgreSQL을 제안한다. AWS라면 EC2와 RDS가 예시다. R2와 공개 도메인은 유지한다.
2. **빈 환경에서 연습하기.** 네트워크·방화벽·VM·DB·비밀값 참조·모니터링을 인프라 코드로 재현한다. 저장소에 실제 비밀값과 상태 파일을 넣지 않는다. 같은 PostgreSQL 메이저 버전, 확장, 정렬 규칙, 시간대, TLS, 연결 한도와 필요한 권한을 확인한다. 같은 다이제스트로 배포하고 격리한 사본으로 복구 시간을 잰다. 대상 인증서와 외부 진입 경로, 고정 Host를 통한 리디렉션과 MCP 발급자도 미리 점검한다.
3. **전송 방식 고르기.** 쓰기 차단부터 전체 덤프·전송·복원·검증까지 두 차례 모두 10분 안에 끝나면 이 방법을 쓴다. 넘으면 사설 연결로 논리 복제를 먼저 붙인다. 복제 중 DDL 변경을 멈추고 스키마와 시퀀스, 갱신·삭제에 필요한 키와 복제 슬롯의 WAL 보관량을 별도로 확인한다. 인터넷에 5432를 열지 않는다. [PostgreSQL 논리 복제의 제약](https://www.postgresql.org/docs/current/logical-replication-restrictions.html)
4. **한 곳만 쓰게 전환하기.** 프론트 CNAME은 유지하고 API 레코드의 TTL만 기존 TTL이 한 번 이상 지날 만큼 일찍 낮춘다. 새 환경의 쓰기와 예약 작업을 막아 둔다. 전환 시 홈서버에서 새 쓰기·토큰 발급·MCP·예약 작업을 멈추고 진행 중인 요청과 업로드를 비운다. 읽기 경로에도 부수 효과가 있으면 점검 응답을 준다. 기존 앱의 DB 쓰기 권한과 연결, R2 쓰기 경로를 차단한다. 최종 덤프 또는 마지막 트랜잭션의 대상 반영을 확인한다. 논리 복제는 마지막 변경 적용을 확인한 뒤 중지하고 시퀀스를 맞춘다.
5. **비교 후 개방하기.** 행 수, 주요 키와 버전, 시퀀스의 다음 값, Flyway 이력, 파일 목록·소유자, 마지막 저장 기록을 대조한다. 불일치가 없을 때 새 환경만 쓰기를 허용한다. 전환 전에 준비한 전용 원본 주소로 기존 게이트웨이의 JaNovel API 요청을 넘기고 API 레코드만 바꾼다. 원본 인증서 검증과 Host 전달을 확인하고 서비스 도메인을 다시 조회해 프록시가 자신으로 돌아오지 않게 한다. 이전 IP로 온 요청도 같은 새 DB에만 도달해야 한다. 로그인·토큰 갱신·저장·녹음·MCP·기존 두 서비스와 새 백업의 복원을 확인한다.
6. **되돌리기 경계.** 대상에서 첫 쓰기 전이면 대상 연결을 막고 기존 환경만 다시 연다. 대상에서 쓰기 시작 후에는 새 DB를 원본으로 유지해 앱만 이전 버전으로 바꾼다. DB까지 되돌려야 하면 쓰기를 다시 차단하고 변경분 또는 최신 전체 사본을 역이관·대조한 뒤 연다. DNS만 원복하면 새 글이 사라질 수 있다. 구 DB는 쓰기 차단 상태로 7일 보존 후 백업·삭제 정책에 따라 폐기한다. 이전 경로와 불필요한 키도 회수한다.

## 7. 실행 순서와 합격 기준

아래 경로는 구현할 때의 작업 경계다. 계획 단계에서 운영 서버나 사용자 데이터를 변경하지 않는다. 각 단계는 격리한 DB·저장소와 합성 데이터로 실패 조건을 먼저 재현하고 같은 조건에서 통과를 확인한다.

| 단계 | 작업할 곳 | 다음 단계로 넘어갈 조건 |
|---|---|---|
| 1. 격리 환경 | `backend/Dockerfile`, `backend/src/main/resources/application-prod.yaml`, `infra/compose.yaml`, `infra/nginx/` | 새 호스트에서 빈 DB로 시작된다. 개발 로그인·시드·Swagger는 닫히고 필수 키가 없으면 시작이 중단된다. Chromium 렌더링과 R2 시험 버킷 왕복이 성공한다. |
| 2. 복구 기반 | `infra/backup/`, `global/storage/StoredFileCleanup`, 복구 절차서 | 백업 도중 녹음 교체, R2 읽기 실패, 디스크 부족을 재현한다. 불완전한 사본을 거절하고 이전 정상본에서 복구한다. **개인 실데이터 저장 전 필수**다. |
| 3. 전환 안전성 | `domain/auth`, `domain/mcp`, `domain/application`, `domain/chat`, `global/security`, Flyway와 DBML | 두 JVM에 요청을 교대로 보내 4절의 모든 조건을 시험한다. 기존 계정별 한도와 권한을 유지한다. 출시 이력에 맞춰 마이그레이션 규칙을 적용한다. |
| 4. 빌드와 배포 자동화 | `.github/workflows/`, `infra/deploy.sh`, `infra/tests/` | 정상 전환, 후보 시작 실패, 설정 오류, 전환 도중 스크립트 종료, 느린 AI 응답과 자동 복귀를 시험한다. 이전 버전으로 돌아간 뒤에도 새 버전에서 저장한 글이 남는다. |
| 5. 최초 연결과 개인 사용 | Cloudflare Pages, 별도 `home-gateway` 저장소, DNS·TLS, Google OAuth | 실제 두 주소에서 로그인·쿠키 갱신·ETag 저장·녹음·재생·MCP 승인을 확인한다. 다른 출처의 요청은 차단한다. 기존 두 서비스의 인증서와 헬스, DevChat 경로가 유지된다. 백업 신호 누락과 인증서 만료 임박 경보를 시험한다. |
| 6. 공개 전 검증 | 배포 시험과 복구 훈련 기록, [제품 공개 조건](../../planning/01-product-plan.md#개발-순서와-완료-확인) | 전환 3회와 복귀 1회 동안 1초 간격으로 새 연결을 열어 검사한다. 배포로 인한 5xx·정적 파일 404·저장 누락·중복 쓰기 0건, 권한 우회 0건, 복구 목표 충족을 확인한다. MCP는 A4·A5를 별도 판정한다. |
| 7. 이전 리허설 | `infra/cloud/`와 이전 절차서 | 빈 환경 재현, 이전 시간 측정, 전환 전·후 실패 시나리오와 한 곳만 쓰기 검증을 마친 뒤 실제 이전 일정을 정한다. |

**검증 방법.** 백엔드는 `backend/`에서 `./gradlew test`, 프론트는 `npm --prefix frontend test`와 `npm --prefix frontend run build`를 실행한다. 인프라는 Compose 설정 검증과 격리된 두 슬롯 전환·복구 시험을 별도로 수행한다. 실서비스에 부하를 가하지 않는다. 운영 관측 항목은 릴리스별 오류율과 응답 시간, 미완료 작업 수, 메모리·디스크·DB 연결, 인증서 만료일, AI 지출, 마지막 정상 백업 시점이다. 측정값과 훈련 결과는 [의사결정 로그](../../DECISION_LOG.md) 또는 별도 실험 기록에 남긴다.
