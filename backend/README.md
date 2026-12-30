# JaNovel 백엔드

Java 21·Spring Boot 백엔드다. PostgreSQL 스키마와 JPA 엔티티, 공고 가져오기와 지원 건·문항, 일정, 면접 준비와 질문별 녹음 저장 API가 구현되어 있다. 녹음 파일과 공고 이미지는 S3 호환 저장소(개발은 MinIO)에 둔다. 업무 API는 JaNovel이 발급한 JWT를 요구한다. 프론트는 Google 로그인 또는 로컬 개발 로그인으로 토큰을 받아 API에 보낸다. [제품 기획과 저장 설계](../docs/planning/01-product-plan.md)

## 개인 운영 배포

[설치와 전환](../infra/README.md) · [백업과 복구](../infra/backup/README.md)

홈서버의 `prod`는 HTTPS로 `https://janovel.o-r.kr` 한 출처만 허용한다. 이메일 인증이 완료된 Google 계정으로 로그인하면 첫 방문 때 해당 계정의 사용자를 만든다. Google에 등록할 URI는 `https://api.janovel.o-r.kr/login/oauth2/code/google`이다. 개발 로그인, 시드, Swagger는 운영에서 꺼진다. [MCP 연결](#연결-설정)에는 `https://api.janovel.o-r.kr/mcp`와 OAuth를 사용한다. 운영의 Google·R2·서명 키는 백엔드 전용 파일로 전달한다. AI 키는 기본으로 설치하지 않는다.

공유 PostgreSQL에 두 서버의 로그인 대기, MCP 승인, 공고 이미지 작업의 요청자와 결과, 호출 횟수, 중복 실행 방지 기록을 둔다. 서버 교체 중에도 기존 서명 키와 데이터베이스를 유지한다. 외부 호출을 시작한 프로세스가 사라지면 처리 자체를 다른 서버가 이어받지는 않는다. 90초짜리 잠금이 풀린 뒤 재시도할 수 있다.

## Google 로그인

Google OAuth 클라이언트 설정은 `backend/.env`의 `GOOGLE_CLIENT_ID`와 `GOOGLE_CLIENT_SECRET`에서 읽는다. 로컬의 승인된 리디렉션 URI는 `http://localhost:5173/login/oauth2/code/google`이다.

`local` 프로필의 `POST /api/auth/dev-login`은 고정된 개발 계정으로 로그인한다. 로컬 백엔드는 시작할 때 개발 계정이 없으면 만들고, 지원 건이 0개면 [예시 JSON](src/main/resources/dev-seed/sample-workspace.json)의 지원 건 4건과 작성 이력·일정·면접 준비를 한 트랜잭션으로 넣는다. 지원 건이 하나라도 있으면 초기화를 건너뛴다. 개발 계정의 지원 건을 모두 지우면 백엔드를 다시 켤 때 예시를 넣는다. 예시가 쓰는 상태 이름이 계정에 없으면 이름을 표시한 예외를 내고 백엔드 시작을 멈춘다.

로그인 유지와 종료는 각각 `POST /api/auth/refresh`, `POST /api/auth/logout`을 쓴다. 이 세 API는 허용된 `Origin`을 요구한다. 기본 허용 출처는 `http://localhost:5173`이다. 프론트를 `http://127.0.0.1:5174`에서 열 때는 백엔드 실행 환경에 `JANOVEL_AUTH_ALLOWED_ORIGINS=http://127.0.0.1:5174`를 넣는다. 배포 환경에서는 서비스 출처를 지정한다. [인증과 계정 기획](../docs/planning/10-authentication-plan.md)

Google 로그인 대기는 전체 기본 1,000개 브라우저, 브라우저마다 최근 4개 요청까지 5분 동안 유효하다. Tomcat의 임시 세션 상한은 인스턴스마다 적용한다. 상한은 `JANOVEL_AUTH_MAX_OAUTH_SESSIONS`로 조정한다. 계정 UUID와 만료 토큰 조회 인덱스는 통합 V1에 포함한다.

## JaNovel MCP

모든 프로필에서 `POST /mcp`를 Streamable HTTP로 제공한다. 호출마다 DB에서 불투명 토큰을 확인하고 MCP 세션은 만들지 않는다. 웹 JWT는 `/api`의 업무 요청에만 쓴다. [인가 설계](../docs/planning/10-authentication-plan.md#janovel-mcp-커넥터) · [도구와 입력 규칙](../docs/planning/05-local-agent-chat-review.md#내-ai에서-janovel-쓰기-mcp)

| 연결할 때 선택하는 작업 | 쓰기 도구 | 함께 허용하는 조회 |
| --- | --- | --- |
| `experiences.import` | `import_experiences` | 없음 |
| `postings.add` | `add_posting` | `list_applications` |
| `schedule.add` | `add_schedule` | `list_applications`, `list_schedules`(최대 93일) |
| `submissions.read` | 없음 | `list_applications`, `list_submissions` |
| `interview.questions` | `add_interview_questions`, `update_interview_question` | `list_applications`, `list_interview_questions` |
| `writing.manage` | `create_writing_version`, `update_writing_draft`, `create_snapshot`, `update_writing_version`, `update_snapshot` | `list_applications`, `list_essay_questions`, `list_writing_history` |
| `submissions.change` | `update_submission` | `list_applications`, `list_submissions` |
| `insights.write` | `save_posting_insight` | `list_applications`, `get_application_posting` |

- `list_applications`는 마감 날짜와 시각을 함께 반환한다. `list_schedules`는 조회 기간 안에 날짜가 정해진 내 지원 마감을 일반 일정과 함께 반환한다. 마감은 공고에서 읽으며 별도 일정 행을 만들지 않는다.
- 기존 연결을 갱신해도 새 권한이 생기지 않는다. 추가 작업을 쓰려면 외부 AI에서 JaNovel을 다시 연결하고 작업을 선택한다. 이 도구들은 JaNovel의 모델을 호출하지 않는다.
- `list_essay_questions`는 `applicationId`가 없으면 공통 문항을 읽는다. `list_writing_history`는 제출본을 제외한다. `update_writing_draft`와 `create_snapshot`은 조회한 `draft.revision`을 받는다. 기존 버전을 수정할 때 기준 스냅샷에 없는 원문은 ‘AI 수정 전’ 스냅샷으로 먼저 남긴다.
- `list_submissions`는 지정한 제출본만 웹의 문항 번호와 함께 반환한다. `update_submission`의 `expectedUpdatedAt`은 해당 문항의 `updatedAt` 또는 미지정일 때 `none`이다. 기존 제출본은 `body`로 고친다. `snapshotId` 또는 `versionId`와 `revision`으로 지정·교체하려면 같은 연결에서 `writing.manage`도 허용해야 한다.
- 면접 질문은 같은 문구를 건너뛰고 지원 건마다 200개까지 추가한다. `add_interview_questions`는 같은 지원 건의 면접 일정 `clientId`를 `roundId`로 받는다. 생략하면 한국 날짜를 기준으로 진행 중이거나 다가오는 첫 면접, 최근 등록한 날짜 미정 면접, 가장 최근에 지난 면접 순으로 고른다. 저장한 회차를 링크에 포함하며 면접 일정이 없으면 지원 건의 면접 준비로 연결한다. 수정은 조회한 `version`과 질문 식별자로 한 건씩 한다. 녹음과 연습 기록은 전달하지 않는다. 삭제와 제출본 해제는 웹에서 한다.
- 전체 도구는 권한과 관계없이 목록에 보인다. SDK 입력 검증을 통과한 도구 호출은 사용자별 분당 30회까지 받는다. 권한 부족과 횟수 초과는 도구 오류로 알린다. 같은 공고·일정 요청을 다시 보내면 기존 식별자를 돌려준다.
- `add_posting`의 `deadline.kind`는 웹 API와 같은 소문자를 쓴다. `fixed`는 날짜가 필수이고 시각은 선택이다(`YYYY-MM-DD`, `HH:mm`). `rolling`, `until_filled`, `always_open`은 종류만 보낸다. 마감을 모르면 `deadline`을 생략한다.
- `GET /api/mcp/clients/{clientId}`와 `POST /api/mcp/approvals`는 웹에서 앱을 확인하고 작업을 승인할 때 쓴다. `GET /api/mcp/connections`는 유효한 연결을 앱별로 묶는다. `scopes`는 앱에 허용한 작업의 합집합이고 `scopeSets`는 한 번에 승인한 작업 조합이다. `DELETE /api/mcp/connections/{clientId}`는 같은 사용자가 그 앱에 대해 다른 세션에서 승인하고 아직 코드를 받지 않은 요청도 취소한 뒤 발급한 인가를 모두 지운다. 대기 중인 승인은 PostgreSQL에 5분간 보관하고 승인한 브라우저에서 한 번만 쓸 수 있다.
- `GET /api/experience-inbox`로 받은 경험을 읽고 `POST /api/experience-inbox/accept`와 `DELETE /api/experience-inbox`에 `{"ids":[1,2]}` 형식으로 선택한 번호를 보낸다. 재시도한 번호와 다른 계정의 번호는 무시한다. 내 경험 한도 초과(400)나 `inbox-{id}` 식별자 충돌(409)이면 묶음 전체가 받은 경험에 남는다. 두 보관함은 계정당 각각 1,000개다.

### 연결 설정

- `janovel.mcp.public-url`은 발급자 겸 외부 주소다. 기본값은 `http://localhost:5173`이다. 끝에 슬래시나 `/mcp`를 붙이지 않는다. 이 주소를 `O`라고 할 때 아래의 단일 주소 터널 예시에서는 `janovel.auth.allowed-origins`를 `O`, `janovel.auth.frontend-url`을 `O/`로 맞춘다. [운영 설정](src/main/resources/application-prod.yaml)에서는 `API_ORIGIN`이 발급자이고 승인 화면은 `FRONTEND_ORIGIN`의 `/connect`에서 열린다.
- `O/.well-known/oauth-authorization-server`의 `issuer`는 `O`, `O/.well-known/oauth-protected-resource/mcp`의 `resource`는 `O/mcp`여야 한다. 인증하지 않은 MCP 요청은 401과 `WWW-Authenticate`로 두 번째 주소를 안내한다.
- HTTPS에서 고정 콜백을 쓰려면 `authorization_servers`에 같은 `O`가 있고 인가 서버 메타데이터에 `authorization_response_iss_parameter_supported: true`가 있어야 한다. 성공과 오류 콜백의 `iss`도 `O`와 정확히 일치해야 한다. [ChatGPT 콜백 선택 기준](https://developers.openai.com/plugins/build/auth#protect-callbacks-with-issuer-identification) · [RFC 9207](https://www.rfc-editor.org/rfc/rfc9207.html#section-2)
- `POST /oauth2/register`는 IP별 시간당 20회로 제한한다. 모든 콜백이 `janovel.mcp.allowed-redirect-uris`에 있어야 한다. 기본값은 `https://claude.ai/api/mcp/auth_callback`, `https://claude.com/api/mcp/auth_callback`, `https://chatgpt.com/connector_platform_oauth_redirect`다. 목록을 지정하면 기본값 전체를 대체한다.
- 인가 코드 교환은 PKCE S256을 사용한다. `janovel.mcp.access-token-ttl`은 `PT1H`, `janovel.mcp.refresh-token-ttl`은 `P30D`다. `offline_access`를 승인하면 공개 클라이언트에도 매번 교체하는 리프레시 토큰을 발급한다.

### 임시 터널로 점검하기

터널은 개발 계정 로그인까지 외부에 공개한다. 테스트 전용 데이터만 사용하고 기존 서버가 8080·5173 포트를 쓰고 있다면 먼저 분리한다. 아래 명령은 저장소 루트에서 각각 별도 터미널로 실행한다. Docker와 JDK 21이 필요하다.

1. 먼저 `(cd backend && ./gradlew bootJar)`로 실행 파일을 만들고 `npm --prefix frontend run dev`로 Vite를 켠다.
2. `cloudflared tunnel --no-autoupdate --url http://127.0.0.1:5173`을 실행한다. PATH에 없다면 설치된 실행 파일의 경로를 쓴다. 출력된 HTTPS 주소를 다음 명령의 `O`에 넣는다.
3. 아래 명령으로 격리한 PostgreSQL·MinIO와 `local` 서버를 켠다. 임시 디렉터리에서 실행하므로 개발용 `backend/.env`를 읽지 않는다. Inspector만 시험할 때는 실행 전에 `export MCP_CALLBACKS=http://127.0.0.1:6276/oauth/callback`을 설정한다. Claude·ChatGPT에서는 `unset MCP_CALLBACKS`로 기본값을 쓰거나 실제 관리 화면과 대조한 정확한 콜백만 쉼표로 구분해 지정한다.

```sh
O='https://발급된-호스트.trycloudflare.com'
O="$O" bash <<'JANOVEL_MCP'
  set -e
  jar="$PWD/backend/build/libs/janovel-0.0.1-SNAPSHOT.jar"
  pg= s3=
  tmp=$(mktemp -d -t janovel-mcp.XXXXXXXX)
  cd "$tmp"
  trap 'if [ -n "${pg:-}" ]; then docker rm -fv "$pg" >/dev/null; fi
        if [ -n "${s3:-}" ]; then docker rm -fv "$s3" >/dev/null; fi
        cd / && rmdir "$tmp"' EXIT
  trap 'exit 130' INT TERM
  export POSTGRES_PASSWORD=$(openssl rand -hex 20)
  export MINIO_ROOT_USER=isolated MINIO_ROOT_PASSWORD="$POSTGRES_PASSWORD"
  pg=$(docker run -d --rm --log-driver=none -p 127.0.0.1::5432 -e POSTGRES_PASSWORD postgres:16-alpine)
  s3=$(docker run -d --rm --log-driver=none -p 127.0.0.1::9000 -e MINIO_ROOT_USER -e MINIO_ROOT_PASSWORD \
    --tmpfs /data:rw,uid=65532,gid=65532,size=512m chainguard/minio@sha256:8f5871e8b468f4495c6c25abd7823e8b41dd8e74eb3c6befc0447a22bcb24ad5 server /data)
  dbport=$(docker port "$pg" 5432 | cut -d: -f2)
  storageport=$(docker port "$s3" 9000 | cut -d: -f2)
  env -i PATH="$PATH" HOME="$HOME" SPRING_PROFILES_ACTIVE=local SPRING_DOCKER_COMPOSE_ENABLED=false \
    SPRING_DATASOURCE_URL="jdbc:postgresql://127.0.0.1:$dbport/postgres" \
    SPRING_DATASOURCE_USERNAME=postgres SPRING_DATASOURCE_PASSWORD="$POSTGRES_PASSWORD" \
    JANOVEL_STORAGE_PORT="$storageport" JANOVEL_STORAGE_ACCESS_KEY="$MINIO_ROOT_USER" \
    JANOVEL_STORAGE_SECRET_KEY="$MINIO_ROOT_PASSWORD" JANOVEL_MCP_PUBLICURL="$O" \
    JANOVEL_AUTH_ALLOWEDORIGINS="$O" JANOVEL_AUTH_FRONTENDURL="$O/" \
    JANOVEL_AUTH_SECURECOOKIE=true SERVER_SERVLET_SESSION_COOKIE_SECURE=true \
    GOOGLE_CLIENT_ID=unused GOOGLE_CLIENT_SECRET=unused \
    ${MCP_CALLBACKS:+"JANOVEL_MCP_ALLOWEDREDIRECTURIS=$MCP_CALLBACKS"} java -jar "$jar"
JANOVEL_MCP
```

4. 터널 주소에서 **개발 계정으로 로그인**을 사용한다. `local`에만 있는 로그인이다. Google 로그인용 리디렉션 URI와 MCP 앱의 콜백은 별개다. [프론트 연결 순서](../frontend/README.md#내-경험과-ai-채팅)를 따른다.
5. Inspector로만 점검할 때는 별도 터미널에서 아래 JSON의 주소를 바꿔 임시 `config.json`으로 저장한다. `npx @modelcontextprotocol/inspector@2.18.0 --cli --config config.json --server ja --method tools/list`로 연결하고 앱 이름과 작업별 권한을 확인한다. `tools/call`로 위 도구를 호출하고 웹에서 결과를 확인한다. 연결 해제 뒤 `--stored-auth-only`로 같은 연결을 재사용하면 401이다. 토큰·인가 코드·도구 입력과 결과 본문은 기록하지 않는다.
```json
{"mcpServers":{"ja":{"type":"streamable-http","url":"https://발급된-호스트.trycloudflare.com/mcp","oauth":{"scopes":"experiences.import postings.add schedule.add offline_access"}}}}
```

6. 점검이 끝나면 연결을 끊고 터널부터 Ctrl+C로 종료한다. 백엔드를 종료하면 위 명령에서 만든 컨테이너와 데이터가 삭제된다. Vite도 종료하고 Inspector용 임시 파일을 지운다. 터널을 다시 열면 공개 주소를 다시 맞춰야 한다.

## 공고 링크 가져오기

공개 공고 링크는 표준 `JobPosting` 데이터와 상세 텍스트를 먼저 읽는다. 본문이 부족하면 Chromium으로 렌더링해 접힌 내용과 상세 iframe도 읽는다. Java가 수집한 본문을 OpenAI Responses API로 전달한다. 긴 이미지 공고는 글자 해상도를 유지하도록 세로로 나누어 한 요청으로 보내며, 사용자 첨부 이미지도 모델의 이미지 입력으로 보낸다. 화면에서 등록한 지원 건은 백엔드 API로 저장한다. [API 명세와 실행 예제](#api-문서)

링크와 이미지 가져오기 응답은 공고와 모집 직무 각각에 `deadlineKind`를 담는다. 날짜 지정은 `fixed`, 수시채용은 `rolling`, 상시채용은 `always_open`, 미정과 채용 시 마감은 `unknown`이다. 마감 정보가 없으면 빈 문자열이며 이때만 직무가 공통 마감을 따른다. 지원 건을 저장할 때 미정은 `deadline: null`로 보낸다.

같은 링크 공고의 추출 결과는 `postings`에 공고 키별로 저장한다. 6시간(공고나 모집 직무의 마감이 24시간 안이면 1시간) 동안은 원문을 읽지 않고 저장한 결과를 돌려주며 응답 헤더 `X-Posting-Reused: true`를 붙인다. 그 뒤에는 원문을 다시 읽어 모델에 보낼 입력(본문과 이미지 조각)이 같으면 모델 없이 저장본을 쓴다. 요청에 `"refresh": true`를 보내면 저장본을 건너뛰고 새로 추출한다. 같은 공고의 동시 요청은 한 인스턴스 안에서 추출을 함께 기다린다. 다른 서버에서는 공고 키별 잠금을 얻은 후 새 저장본을 확인한다. 추출 규칙을 바꾸면 `PostingImports.RULES_VERSION`을 올려 저장본을 다시 추출하게 한다. 실패한 추출, 본문 이미지를 하나라도 받지 못한 추출, 이미지 공고, 루트 주소처럼 같은 공고를 식별할 수 없는 주소는 저장하지 않는다. 진행 중인 확인이 저장본을 재사용하면 다시 가져오기는 그 뒤 한 번 더 추출한다.

`backend/.env`의 `OPENAI_API_KEY=` 뒤에 키를 넣고 `backend/`에서 백엔드를 실행한다. 배포 환경에서는 같은 이름의 환경 변수를 지정할 수 있다. 키가 비어 있으면 서버는 시작되고 공고 가져오기 요청에 `503 POSTING_MODEL_UNAVAILABLE`을 반환한다. [OpenAI API 키 가이드](https://developers.openai.com/api/docs/quickstart)

공고 모델의 기본값은 `gpt-5.4-mini-2026-03-17`이다. 다른 모델을 쓰려면 같은 파일이나 배포 환경에 `OPENAI_POSTING_MODEL`을 지정하고 백엔드를 다시 실행한다. 모델은 Responses API의 이미지 입력과 Structured Outputs를 지원해야 한다.

```dotenv
OPENAI_POSTING_MODEL=gpt-6-luna
```

브라우저 경로를 쓰려면 `backend/`에서 `./gradlew installPostingBrowser`를 한 번 실행한다. 이미 설치된 Chrome을 사용할 때는 `JANOVEL_POSTINGS_BROWSER_CHANNEL=chrome`으로 백엔드를 실행한다. 브라우저 워커는 기본 두 개이며 `JANOVEL_POSTINGS_BROWSER_WORKERS=1`로 줄일 수 있다.

공고 가져오기는 계정별·경로별로 최근 60초에 10회까지 받는다. 넘으면 `429 TOO_MANY_REQUESTS`와 초 단위 `Retry-After`를 반환한다. 이미지 작업 상태는 요청한 계정만 조회하며 조회 횟수는 이 한도에 포함하지 않는다. [요청 제한과 동시 처리](../docs/planning/13-request-limits.md)

이미지 작업의 실행 슬롯은 기본 두 개다. `JANOVEL_POSTINGS_IMAGE_WORKERS`로 1~3개를 지정할 수 있다. 대기열은 최대 세 건이며, 작업당 10초를 임시 추정치로 써 접수부터 23초 안에 끝낼 수 있는 작업을 받는다. 링크와 첨부 이미지의 OpenAI 호출은 두 서버를 합쳐 기본 여덟 건까지 동시에 실행되며 `JANOVEL_POSTINGS_MODELSLOTS`로 1~16건을 지정할 수 있다. 서버별 동시 호출 상한도 같은 수다. 링크는 브라우저나 모델 자리가 차면 각 단계에서 최대 3초를 기다린다. 이 대기 시간도 링크 수집·모델 호출의 27초 제한에 포함된다. 기다리는 링크는 요청 스레드를 붙잡으므로 단계마다 서버 전체 8건까지만 기다리고, 넘으면 바로 `503 POSTING_IMPORT_BUSY`다. 첨부 이미지 작업은 모델 자리가 차면 접수 후 23초 제한 안에서 자리가 날 때까지 기다린다.

## 공고 문항 자동 채움

같은 공고·직무에 사용자가 등록한 문항을 계정마다 한 표로 저장한다. 서로 다른 계정 3명이 같은 세트를 넣으면 조회에 돌려주고, 서로 다른 계정 3명이 제보로 다름을 표시한 세트는 돌려주지 않는다. 비교 규칙은 [공고 재사용 기획](../docs/planning/09-posting-reuse-and-ai-insights.md#이전-사용자가-입력한-공고-문항-자동-채움)을 따른다. 모든 프로필에서 켜지며 로그인이 필요하다. [API 문서](#api-문서)

## 일정·면접 준비·녹음

로그인한 계정의 일정, 면접 준비, 질문별 녹음을 저장한다. 모든 프로필에서 켜지며 로그인이 필요하다. 다른 사용자의 자료는 없는 자료와 같은 `404`로 응답한다. [설계](../docs/planning/14-schedule-interview-sync.md) · [API 문서](#api-문서)

- **일정.** `GET /api/schedule-items`, `PUT·DELETE /api/schedule-items/{clientId}`. 개인 일정과 지원 건 일정(`applicationId`)을 한 테이블에 둔다. 지원 건의 면접에만 `interviewType`(직무, 인성, 임원, 직무·인성)을 지정할 수 있다. 수정할 때 생략하면 기존 유형을 유지하며, 다른 절차로 바꾸면 지운다. `clientId`는 브라우저가 만든 id다. PUT의 `If-Match` 0은 생성만, 양수는 기존 일정 수정만 허용한다. DELETE에도 읽은 버전을 보내며 없거나 달라졌으면 409다. 일정 PUT·DELETE에 헤더가 없으면 400 `INVALID_VERSION`이다. 일정마다 버전이 있어, `If-Match`가 지금 버전과 다르면 `409 SCHEDULE_CONFLICT`다. 내 것이 아닌 지원 건을 가리키면 `404 APPLICATION_NOT_FOUND`, 만든 일정의 지원 건을 바꾸면 `400 SCHEDULE_APPLICATION_FIXED`다. 지원 건 일정은 날짜 없이 저장할 수 있고 개인 일정은 날짜가 필요하다. 지원 마감일과 제목·메모·색은 지원 건 기본 정보의 `deadline`으로 저장한다. 일정 API와 MCP `add_schedule`에서 지원 건에 연결할 때는 `kind=event`만 허용한다. `type`은 면접·과제·코딩테스트·기타 중 하나이며 지원 건에서 생략하면 기타로 저장한다. 종료 시각을 넣으려면 시작 시각이 필요하며 같은 날 종료 시각이 더 빠르면 거절한다. `마감`을 새로 지정하면 일정 API는 400 `SCHEDULE_DEADLINE_RESERVED`를 반환한다. 기존 마감 일정은 같은 유형으로 수정하거나 다른 유형으로 바꿀 수 있다.
- **면접 목록 요약.** `GET /api/interviews`는 내 지원 건별 질문 수와 최신순 연습 기록(id·createdAt·duration·mode)을 반환한다. 같은 시각은 저장 순서를 유지하고 질문·답변·메모 본문은 제외한다. 준비가 없으면 0과 빈 배열이다.
- **반복 일정 한 날짜 수정.** `PUT /api/schedule-items/{clientId}/occurrences/{date}`에 원본의 양수 버전(`If-Match`), 새 일정 ID(`replacementId`), 반복 없는 개인 일정(`replacement`)을 보낸다. 회차 제외와 새 일정 생성을 한 트랜잭션에서 처리하고 `original`과 `replacement`를 반환한다. 원본 버전·회차가 유효하지 않거나 새 ID가 중복되면 `409 SCHEDULE_CONFLICT`로 두 변경 모두 취소한다. 제외일 1,000개를 넘으면 `400 SCHEDULE_SKIP_LIMIT`이다.
- **이력서.** 계정 기본값은 `GET·PUT /api/resume`, 지원 건 제출본은 `GET·PUT /api/applications/{id}/interview/resume`이다. `PUT`은 `If-Match`(최초 0)와 본문 `body`(40,000자 이하)를 받는다. PDF는 `multipart/form-data`로 `file`(10MB 이하)과 확인한 본문을 함께 보낸다. 제출본에 JSON `defaultVersion`만 보내면 해당 버전의 기본 이력서 본문과 원본 참조를 복사한다. 원본은 저장소에 보관하며 서명 주소는 5분간 유효하다. 마지막 참조가 사라지면 정리 작업에서 지운다. 빈 본문은 삭제, 버전 불일치는 `409 INTERVIEW_MATERIAL_CHANGED`다.
- **포트폴리오.** 지원 건 소유자가 `GET·PUT·DELETE /api/applications/{id}/portfolio`에서 PDF 하나를 관리한다. `PUT`과 `DELETE`에는 조회한 버전을 `If-Match`로 보낸다(처음 0). `PUT`은 `multipart/form-data`의 `file`에 PDF(최대 10MB)를 받고 선택 필드 `body`에 사용자가 확인한 본문(최대 40,000자)을 받는다. 본문을 생략하면 원본만 저장한다. 교체·삭제 시 기존 본문은 남지 않는다. 등록·교체·삭제 시 버전이 올라가며 버전이 다르면 `409 INTERVIEW_MATERIAL_CHANGED`로 거절한다. PDF 서명 주소는 5분 동안 유효하며 참조가 사라진 파일은 정리 작업이 지운다.
- **면접 인사이트.** 일정 저장 API에서 지원 건에 새 면접을 만들면 저장 완료 후 회사명과 직무만 비동기 웹 조사에 보낸다. API 키가 없으면 자동 조사를 건너뛴다. 조사 실패는 일정 저장에 영향을 주지 않는다. `GET /api/applications/{id}/interview/research`는 조사 상태(`none`, `running`, `ready`, `failed`), 완료 시각과 출처를 확인한 회사 소식·직무 과제·면접 후기 요약을 최대 8건 반환한다. `POST /api/applications/{id}/interview/research?requestId={uuid}`는 조사를 요청한다. 진행 중이면 `running=true`를 돌려주고, 2분 이상 미완료된 작업은 다시 요청할 수 있다. 자동 조사도 수동 조사와 같은 사용자별 한도와 AI 처리 자리를 쓴다. 같은 회원·회사·직무에서 7일간 재사용한다. `OPENAI_INSIGHT_MODEL` 기본값은 `gpt-6.2-sol`, 추론 강도는 `high`, 모델 제한 시간은 75초다.
- **면접 예상 질문.** `POST /api/applications/{id}/interview/suggestions`. 면접 일정이 있으면 `roundId`를 지정한다. `useSubmissions`는 필수이고 `true`일 때만 화면에서 확인한 문항 ID별 수정 시각(`submissionVersions`)을 대조하고 내용이 있는 제출본을 사용한다. 유효한 공고 인사이트와 내 지원 전략, 내 AI 인사이트와 공개 조사 자료를 함께 참고한다. 이력서와 포트폴리오는 각각 `resumeVersion`, `portfolioVersion`을 지정할 때만 본문에서 이메일·휴대전화 형식을 걸러 보낸다. 선택한 자료의 버전이 바뀌거나 본문이 없으면 `409 INTERVIEW_MATERIAL_CHANGED`를 반환한다. 공고 원문과 항목은 각각 앞 30,000자, 제출본은 앞 30개 문항에서 각각 앞 12,000자를 쓴다. 같은 회차의 기존 질문은 보내고 답변과 녹음은 제외한다. 선택하지 않은 자료를 인용하거나 원문에서 찾을 수 없는 인용, 중복 질문은 제외한다. 제안만으로 면접 준비를 바꾸지 않는다.
  `OPENAI_API_KEY`가 필요하다. `OPENAI_INTERVIEW_MODEL` 기본값은 `gpt-6.3-astra`이며 추론 강도는 `high`다. 질문 생성 모델 제한 시간은 75초다. 제목보다 사용자가 선택한 면접 유형을 우선한다. 회사 근거가 충분하면 회사별 질문을 3개 이상 포함하고 그중 하나는 상위 3개에 배치하도록 지시한다. 서류 간 차이와 개인 기여도까지 고려해 준비 우선순위순으로 10~15개를 요청한다. 근거가 부족하면 더 적게 받을 수 있다. 15개를 초과한 응답은 거절한다. 조사와 생성은 각각 사용자별 60초에 10회까지다. 개인 AI 횟수는 차감하지 않고 두 호출의 토큰 원가를 따로 기록한다. 검색 도구 이용료는 포함하지 않는다.
- **취소.** 두 단계에 같은 `requestId`를 전달한다. `DELETE /api/applications/{id}/interview/suggestions/{requestId}`로 중단을 요청한다. 서버는 호출 전과 응답 대기 중 약 1초마다 확인해 외부 연결을 취소한다. 외부에서 이미 진행한 처리의 비용은 발생할 수 있다.
- **면접 준비.** `GET·PUT /api/applications/{id}/interview`. 자료 출처, 모든 회차의 예상 질문·답변, 연습 기록을 한 번에 바꾼다. 질문의 `roundId`는 같은 지원 건의 면접 일정 `clientId`다. 기존 질문에서 생략하면 저장된 회차를 유지한다. 회차가 없는 질문은 처음 등록한 면접에 연결한다. 일정이 없을 때 작성한 질문은 첫 면접 일정을 등록하면 연결되며 이때 면접 준비 버전이 1 올라간다. 다른 지원 건이나 면접 외 일정에 연결하면 `400 INVALID_INTERVIEW_ROUND`로 거절한다. 면접 PUT은 `If-Match`가 없으면 `400 INVALID_VERSION`이며 처음 생성은 0이다. 지원 건과 따로 버전을 두어 `If-Match`가 다르면 `409 INTERVIEW_CONFLICT`다. 답변과 연습 메모는 12,000자, 질문은 200개, 연습 기록은 1,000개, 기록 하나의 질문은 200개까지 받는다. 각 항목의 한도와 별도로 UTF-8 JSON 요청 전체가 2 MiB를 넘으면 413으로 거절한다. 질문을 빼고 저장하면 그 질문의 녹음에 삭제 요청을 남긴다.
- **답변 흐름**은 질문의 `answerFlow` 배열에 말할 순서대로 보낸다. 항목은 한 줄에 1~40자, 질문당 최대 10개다. 빈 배열을 보내면 지우고 필드를 생략하면 이전 값을 유지한다. [V2](src/main/resources/db/migration/V2__ai_features.sql)는 기존 질문에 빈 배열을 추가한다. 서버를 먼저 갱신한 뒤 화면을 배포한다.
- **AI 추출**은 `POST /api/applications/{id}/interview/answer-flow`에 `{"answer":"현재 답변"}`을 보내 `{"answerFlow":["주문·수령 혼재","창구 분리"]}` 형태로 제안받는다. 현재 답변만 모델에 보내며 면접 준비와 대화 이력은 바꾸지 않는다. `OPENAI_ANSWER_FLOW_MODEL`(기본 `gpt-6-luna`, 추론 강도 `low`)과 `OPENAI_API_KEY`를 쓴다. 키가 없으면 `local`에서도 503을 반환한다. [모델 비교](../docs/planning/11-ai-experiments.md#면접-답변-흐름-모델-비교)
- **추출 한도**는 사용자별로 최근 60초간 10회다. 초과하면 `429 TOO_MANY_REQUESTS`와 `Retry-After`를 반환한다. 대화의 분당 제한과 요금제별 하루·월 횟수에는 포함하지 않는다. 문항 대화와 서비스 전체 AI 호출 자리(기본 16)를 공유하고 호출별 원가를 기록한다.
- **녹음.** `PUT·GET·DELETE /api/applications/{id}/interview/questions/{clientId}/recording`. 올리기는 multipart 파트 `audio`로 받는다. `audio/webm`·`audio/ogg`·`audio/mp4`가 아니면 `415 RECORDING_TYPE_UNSUPPORTED`, 10MB를 넘으면 `413 RECORDING_TOO_LARGE`, 저장소에 못 넣으면 `503 STORAGE_UNAVAILABLE`이다. 서버에 없는 질문이면 `404 INTERVIEW_QUESTION_NOT_FOUND`다. `GET`은 5분 동안 유효한 서명 주소와 녹음 버전 `{url, expiresAt, version}`을 주고, 녹음이 없으면 `404 RECORDING_NOT_FOUND`다. 브라우저는 이 주소로 저장소에서 바로 받는다. `If-Match`에는 최초 PUT이면 `0`, 교체와 DELETE에는 조회한 녹음 UUID 또는 직전 PUT 응답의 `ETag`를 보낸다. 없거나 형식이 틀리면 `400 INVALID_RECORDING_VERSION`, 녹음이 바뀌었으면 `409 RECORDING_CONFLICT`다.

### 파일 저장소

백엔드는 AWS SDK for Java v2로 S3 호환 저장소를 다룬다. 설정은 `janovel.storage.*`다.

| 설정 | 뜻 |
|---|---|
| `endpoint` | 백엔드가 저장소에 붙는 주소. 비우면 AWS S3 기본 주소를 쓴다. |
| `public-endpoint` | 브라우저가 받을 서명 주소의 호스트. 비우면 `endpoint`와 같다. |
| `bucket` | 버킷 이름. 기본 `janovel`이며, 백엔드가 시작할 때 없으면 만든다. |
| `access-key`, `secret-key` | `backend/.env`의 `JANOVEL_STORAGE_ACCESS_KEY`, `JANOVEL_STORAGE_SECRET_KEY`에서 읽는다. |
| `region` | 기본 `us-east-1` |

`local` 프로필은 `endpoint`와 `public-endpoint`를 `http://127.0.0.1:9100`으로 둔다. 개발 [Compose 파일](compose.yaml)의 MinIO도 같은 키를 관리자 계정으로 쓰고 `127.0.0.1:9100`에 뜬다. 처음 실행하기 전에 `backend/.env`에 두 키를 넣는다. 비밀 키는 8자 이상이어야 MinIO가 뜬다. 9100 포트를 다른 프로그램이 쓰면 `.env`에 `JANOVEL_STORAGE_PORT`를 지정한다. 다른 프로필에서는 `JANOVEL_STORAGE_ENDPOINT`, `JANOVEL_STORAGE_PUBLICENDPOINT`처럼 환경 변수로 지정한다.

```dotenv
JANOVEL_STORAGE_ACCESS_KEY=
JANOVEL_STORAGE_SECRET_KEY=
```

버킷은 비공개이고 CORS를 두지 않는다. 객체 키는 `users/<사용자 id>/<용도>/<uuid>`이며 파일마다 `stored_files` 행이 있다. 녹음·공고 이미지를 교체·삭제하거나 질문·지원 건을 지우면 행에 삭제 요청만 남기고, 매분 도는 예약 작업이 저장소 객체와 행을 지운다. 1시간 넘게 올리는 중으로 남은 행도 같이 정리한다. [저장소](src/main/java/com/janovel/global/storage)

격리 테스트는 Chainguard MinIO의 고정 이미지와 일회용 저장소를 쓴다. 기존 개발 Compose의 `minio/minio:latest`는 로컬 사본이 필요하다. 원격 이미지 조회가 거부되므로 기존 볼륨은 보존하고, 새 개발 환경은 볼륨 호환성을 확인한 뒤 전환한다. 홈서버에서 [Cloudflare R2 Standard를 시험할 때](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-java/)는 비공개 버킷을 미리 만들고 `JANOVEL_STORAGE_BUCKET`과 해당 버킷용 키를 지정한다. `JANOVEL_STORAGE_ENDPOINT`에 R2의 S3 API 주소를, `JANOVEL_STORAGE_REGION`에 `auto`를 넣는다. `JANOVEL_STORAGE_PUBLICENDPOINT`를 비워 두면 같은 주소로 서명한다.

## 지원 상태와 공고 이미지

- **지원 건 목록.** `GET /api/applications` 항목에 전형(`stages`), 상태 번호(`statusId`), 문항 수(`questionCount`)를 담는다. 전형과 문항 수는 사용자 단위 쿼리로 읽어 지원 건 수와 상관없이 쿼리 수가 같다.
- **지원 상태 목록.** `GET /api/application-statuses`는 계정의 상태와 각 상태를 쓰는 지원 건 수를 순서대로 준다. 목록이 비었으면 기본 상태 9개를 만든다. `POST /api/application-statuses`로 추가하고 `PATCH /api/application-statuses/{id}`로 이름·색·묶음을 고친다. `PUT /api/application-statuses/order`에는 전체 상태 번호를 새 순서로 보낸다. 상태 목록에는 `If-Match`가 없다. 한 상태의 이름·색·묶음을 함께 바꾸므로 두 탭에서 같은 상태를 고치면 마지막 요청의 값이 적용된다.
- **지원 상태 삭제.** `DELETE /api/application-statuses/{id}`로 지운다. 쓰는 지원 건이 있으면 `moveTo`에 옮길 상태 번호를 보낸다. 옮겨진 지원 건은 각 버전이 오른다. 마지막 상태는 `400 STATUS_LAST_ONE`, 옮길 상태가 빠지면 `400 STATUS_MOVE_REQUIRED`다.
- **지원 건 상태 변경.** `PUT /api/applications/{id}/status`에 `statusId`와 지원 건의 `If-Match`를 보낸다. 없거나 다른 계정의 상태는 `400 STATUS_NOT_FOUND`다. 새 지원 건은 시작 전의 첫 상태를 쓰며, 시작 전 상태가 없으면 전체 목록의 첫 상태를 사용한다. 채용 전형은 별도 API로 고친다.
- **공고 이미지.** `PUT·GET·DELETE /api/applications/{id}/image`. 올리기는 multipart 파트 `image`로 PNG·JPEG·WebP를 받고(`400 IMAGE_TYPE_UNSUPPORTED`), 10MB를 넘으면 `413 POSTING_IMAGE_TOO_LARGE`, 저장소 실패는 `503 IMAGE_STORAGE_UNAVAILABLE`이다. 조회는 5분짜리 서명 주소를 주며 이미지가 없으면 `404 IMAGE_NOT_FOUND`다. 상세의 `hasImage`로 이미지가 있는지 알 수 있다. 이미지는 `If-Match` 대상이 아니고 지원 건 버전을 올리지 않는다.

## 내 공통 자소서와 제출본

내 공통 자소서(`/api/me/essay-template`)는 모든 프로필에서 로그인한 계정의 문항 묶음을 사용한다. 첫 문항을 추가할 때 `If-Match: 0`을 보내고 이후 문항 수정에는 응답의 `version`을 보낸다. 회사 문항과 같은 작성 이력 API로 버전과 스냅샷을 관리한다. 공통 문항의 제출본 지정·해제는 `400 SUBMISSION_NOT_ALLOWED`다. 회사 문항들의 현재 제출본은 `GET /api/applications/{id}/submissions`로 한 번에 받는다. [문항 묶음](../docs/planning/16-question-sets.md) · [API 문서](#api-문서)

웹에서 `PUT·DELETE /api/questions/{questionId}/submission`을 호출할 때 `If-Match`에 편집을 시작할 때의 제출본 `updatedAt`을 그대로 보낸다. 제출본이 없으면 `"none"`을 보낸다. 헤더 누락·형식 오류는 `400 INVALID_VERSION`, 다른 곳에서 먼저 바꿨으면 `409 SUBMISSION_CONFLICT`다.

## 내 경험과 개인 설정

로그인한 사용자는 계정당 경험을 1,000개까지 저장한다. 경험과 프로젝트는 STAR 칸을 쓰고, 학력·자격증·수상·기술은 내용 칸을 쓴다. 개발 계정을 처음 채울 때 경험 목록이 비어 있으면 예시 32건을 추가하고, 개인 설정이 없으면 희망 직무와 문체 선호를 넣는다. [경험 API](src/main/java/com/janovel/domain/experience/api/ExperienceController.java) · [개발 예시](src/main/java/com/janovel/global/devseed/DevSeed.java)

| 메서드 | 경로 | 동작 |
| --- | --- | --- |
| GET | `/api/experiences` | 내 경험 목록 |
| PUT, DELETE | `/api/experiences/{clientId}` | 추가·수정 또는 삭제. 추가에는 버전 0, 수정·삭제에는 읽은 버전을 `If-Match`로 전달 |
| POST | `/api/experiences/import` | 선택한 1~100건 저장. 같은 식별자는 건너뜀 |
| GET, DELETE | `/api/experience-inbox` | 내 계정의 받은 경험 조회 또는 선택한 식별자 삭제 |
| POST | `/api/experience-inbox/accept` | 선택한 받은 경험을 내 경험으로 옮김. 저장 한도를 넘으면 선택 전체를 받은 경험에 유지 |
| GET | `/api/mcp/connections` | 내 계정에 연결된 앱과 허용한 작업 조회 |
| DELETE | `/api/mcp/connections/{clientId}` | 그 앱에 발급한 내 인가를 모두 해제 |
| GET, PUT | `/api/me/settings` | 희망 직무·문체 선호 조회 또는 저장. 최초 버전 0, 저장 시 `If-Match` 필요 |

버전이 다르면 경험은 `409 EXPERIENCE_CONFLICT`, 개인 설정은 `409 SETTINGS_CONFLICT`를 반환한다.

## 개선 요청

V4를 적용하고 백엔드, 프론트 순서로 갱신한다. 모든 프로필에서 로그인한 계정은 `POST /api/improvement-requests`로 `requestId`(UUID)와 `content`(1~1,000자)를 보낸다. 같은 번호로 재시도하면 첫 건만 저장한다. 계정별 최근 60초에 10회까지 허용한다. 계정 번호와 요청 시각은 [요청 제한](../docs/planning/13-request-limits.md)용으로 일시 기록한다. 의견에는 계정과 지원 자료를 붙이지 않는다.

기존·신규 계정의 기본 역할은 `USER`다. Spring Security는 `/api/admin/**` 전체에서 웹 JWT를 검증하고 해당 사용자의 현재 DB 역할이 `ADMIN`일 때만 접근을 허용한다. 인증 실패는 401, 역할이 없거나 계정이 삭제됐으면 403이다. AI `operator` 요금제와 계정 역할은 서로 영향을 주지 않는다.

운영자 지정은 대상 환경에서 로그인한 계정의 `account_id`를 확인한 다음 아래 예시 UUID를 바꿔 실행한다. 반환된 행이 해당 계정 한 건인지 확인한다. 회수할 때는 역할을 `USER`로 바꾼다. 로컬 개발 로그인은 고정 계정을 공유하므로 운영 DB에서는 실제 Google 로그인 계정만 지정한다.

```sql
UPDATE users SET role = 'ADMIN'
WHERE account_id = '00000000-0000-0000-0000-000000000000'
RETURNING account_id, role;
```

서버는 이미 발급한 JWT로도 다음 요청부터 역할 변경을 적용한다. 메뉴는 로그인·갱신 응답의 `user.role`을 사용하므로 화면을 새로고침하면 바로 반영된다. `GET /api/admin/improvement-requests`는 한 응답의 목록(최신순 최대 30건)과 전체·안 읽은 건수를 같은 시점의 데이터로 조회한다. `unread=true`로 미열람 건만 조회하고 `nextBefore`를 다음 요청의 `before`로 쓴다. `PUT /api/admin/improvement-requests/{id}/read`는 모든 운영자가 공유하는 최초 열람 시각을 기록한다.

## 운영자 통계

[운영자 역할](#개선-요청)이 있는 계정으로 조회한다. 두 API는 한국 날짜로 오늘을 포함하며 `days`는 7(기본)과 30만 허용한다. 응답마다 하나의 읽기 전용 `REPEATABLE READ` 트랜잭션을 사용한다.

- `GET /api/admin/dashboard?days=7`은 현재 회원 수, 일별 가입·AI 이용 회원·호출·오류·비용, 기간 내 기능별 호출 수를 반환한다. 가입자와 AI 이용 회원은 현재 남아 있는 계정으로 센다. 이번 달 누적 비용, 전체 미열람 건수, 최근 의견 5건은 기간 선택과 무관하다. 조회로 의견을 읽음 처리하지 않는다.
- `GET /api/admin/ai-usage?days=7`은 전체·기능별·모델별 호출 수, 상태, 토큰, 예상 비용과 평균·95백분위 소요 시간(ms)을 반환한다. 회원별 순위는 호출 수와 산정된 비용이 높은 각 10명의 합집합이다. 동률은 회원 번호순이다. 회원의 이름과 이메일은 포함하지 않는다. 탈퇴 회원의 호출은 전체 통계에만 남고 회원별 순위에서는 빠진다.

[AI 사용량 기록](#openai-사용량과-원가)은 비동기라 늦거나 누락될 수 있다. `costMicrousd`는 백만분의 1달러 단위의 예상 원가다. 합계와 회당 비용에서 미산정 호출(`unpriced`)을 제외한다. AI 오류율은 기록된 호출 중 실패와 시간 초과의 비율이며 미완료는 별도로 센다. 개인 한도에 반영된 횟수와는 다를 수 있다.

## 공고 인사이트

자소서 작성 화면의 인사이트 탭이 쓰는 API다. 모든 프로필에서 열려 있다. 인증한 사용자의 지원 건만 다루며 없거나 다른 계정의 지원 건은 `404 APPLICATION_NOT_FOUND`다. [설계](../docs/superpowers/specs/2026-12-19-posting-insights-design.md) · [요청 제한](../docs/planning/13-request-limits.md)

| 경로 | 동작 |
| --- | --- |
| `GET /api/applications/{id}/insight` | `janovel`(상태·결과·생성 시각·모델·공유 여부·입력 변경 여부·다시 분석 가능 여부, 구독하지 않으면 `locked`)과 `mine`(내 AI 마크다운)을 준다. 요청 제한에서 뺀다. |
| `POST /api/applications/{id}/insight` | JaNovel 인사이트 분석을 요청한다. `?strategy=true`는 현재 조사 결과를 사용해 개인 전략만 요청한다. `202` 대기·분석 중, `403 INSIGHT_SUBSCRIPTION_REQUIRED` 구독 아님, `409 INSIGHT_NOT_DUE` 다시 분석할 조건 아님, `429` 분당 한도 또는 `INSIGHT_DAILY_LIMIT`. |
| `DELETE /api/applications/{id}/insight/mine` | 조회한 `mine.version`을 `If-Match`로 보낸다. 삭제했거나 이미 없으면 204, 버전 누락·오류는 400, 새 분석이 저장됐으면 409다. |

- **구독자.** `user_ai_plans`에 시작·종료 시각 안에서 유효하며 `free`가 아닌 지정이 있는 계정이다. `ai_events`는 구독이 아니다. 구독하지 않은 계정은 요청이 403이고 조회하면 결과 없이 `locked`만 받는다.
- **등록 후 자동 분석.** 구독자가 웹이나 MCP로 지원 건을 새로 등록하면 커밋 뒤 별도 스레드와 트랜잭션에서 분석을 예약한다. 예약 중에는 등록을 처리한 서버가 구독자에게 `queued`를 반환한다. 최신 공유 결과는 재사용한다. 구독하지 않거나 한도에 걸려도 등록은 완료된다. 기존 지원 건은 일괄 처리하지 않는다.
- **내 지원 전략.** 내용이 있는 내 경험과 완료된 공고 조사를 별도의 모델 요청으로 대조한다. 기본 모델은 `gpt-6.3-astra`이며 `OPENAI_STRATEGY_MODEL`로 바꾼다. 공고 조사와 작업 자리를 공유하며 추론 강도 `high`, `store: false`로 웹 검색 없이 요청한다. 두 호출 모두 `ai_usage.feature=insight`로 기록하며 각 요청에 사용한 모델을 남긴다. 전략 생성에 실패하면 사용자가 다시 요청한다. 공고 재조사가 실패해도 이전 조사 결과가 현재 공고와 일치하면 그 결과로 전략만 다시 생성할 수 있다.
- **개인별 보관.** `janovel.strategy`는 지원 건과 계정별로 조회하며 `result`는 `done`일 때만 있다. `empty`는 내용이 있는 경험이 없고 `none`은 미생성 상태다. `queued`·`running`은 처리 중이다. 경험 목록·버전이나 조사 시각이 바뀌면 이전 전략을 숨긴다. 재조사 중이거나 실패한 뒤에도 자료가 그대로면 마지막 성공 전략을 보여 준다. 한 경험의 인용은 하나만 남긴다. `stale`·`none`·`failed`에서 전략을 요청할 수 있다. 경험 원문과 일치하는 인용만 남기며 사용자의 경험을 웹 검색이나 공유 결과에 넣지 않는다.
- **공유와 입력.** 같은 공개 공고·직무의 JaNovel 인사이트는 한 행을 공유한다. 입력은 `postings`의 추출 결과만 쓰고 지원 건에서 고친 내용은 쓰지 않는다. 링크가 없는 공고는 회사·직무·마감일이 같은 공유 행을 찾고, 없으면 지원 건 전용 행을 만든다. 전용 분석은 회사·직무·마감일·공고 항목·전형·원문을 포함한 모델 입력 전체로 변경을 판단한다.
- **분석 작업.** 요청은 DB 작업(`job_state`)으로 쌓는다. 서버마다 작업기가 2초 간격으로 대기 행을 잡아 실행하고, 임차는 4분, 최대 2회 시도하며, 동시 실행은 서버마다 `janovel.insight.concurrency.slots`(기본 4)로 제한한다. 매 시도 직전에 요청 당시와 입력 해시가 다르면 모델을 호출하지 않고 실패로 종료한다. 시도 번호와 임차 기한이 모두 일치하는 작업만 결과나 실패를 기록한다. 이미지 공고를 찾는 회사 키와 마감일은 공유 결과와 함께 성공 시에만 갱신한다. 채팅의 `janovel.ai.concurrency`와 자리가 따로다. `janovel.insight.worker.enabled=false`로 작업기를 끌 수 있다. 다시 분석은 결과 없음·실패·입력 해시 변경·생성 7일 경과일 때만 받는다.
- **공고 웹 조사.** OpenAI Responses API의 `web_search`를 필수로 요청한다. 완료된 검색 호출이 없으면 분석 실패로 처리한다. 기본 모델은 `gpt-6.2-sol`이며 `OPENAI_INSIGHT_MODEL`로 바꾼다. 추론 강도 `high`, 호출 제한 시간 180초, `store: false`다. 지시문은 [`prompts/posting-insight.md`](src/main/resources/prompts/posting-insight.md)에 있다. 결과는 문장 필드 1,000자·배열 8개·`sources` 15개로 정리하고, 본문 속 링크·표식은 지우고, 검색 결과에 없는 출처는 버린다. API 키가 없으면 `local` 프로필에서만 예시 응답(`PreviewInsightModel`)을 돌려주고, 다른 프로필에서는 키 없이 분석하면 실패로 끝난다.
- **제한.** 분석 요청은 사용자별 분당 5회다. 실제로 새 분석을 시작한 요청은 사용자별 한국 시간 하루 20건(`insight_starts`)까지이며 `AiQuota`는 차감하지 않는다.
- **자소서 작성과 첨삭.** 구독자가 JaNovel AI로 초안 생성, 문항 대화, 피드백 또는 답변 반영을 요청하면 공고와 일치하는 완료 결과를 `insight`로 전달한다. 현재 조사와 경험에 맞는 전략이 있으면 `insight.strategy`에 `direction`, `strengths`, `gap`, `writing`만 담는다. 전략의 근거 인용과 면접 조언, 출처 URL, 내 AI 인사이트는 포함하지 않는다. 맞춤법 검사와 경험 추출에는 분석을 넣지 않는다. Codex 요청에는 자동으로 첨부하지 않는다(`InsightChoice.NONE`).
- **문항별 경험 추천.** 추천 시작 시점의 조사와 전략을 기준으로 응답과 저장된 근거를 검증한다. 처음 완성된 자료는 다음 추천부터 사용한다. 기존 자료가 변경되거나 권한이 사라지면 해당 자료에 의존한 추천의 이유와 분석 인용을 숨긴다.
- **내 AI 인사이트.** MCP `insights.write` 권한의 `get_application_posting`과 `save_posting_insight`로 저장한다. 공고 조회의 `deadline`에는 종류·날짜·시각만 담는다. 마크다운은 공백을 뺀 길이 1자 이상, 원문 30,000자 이하이고 NUL 문자는 거절한다. 같은 지원 건에 다시 저장하면 덮어쓴다. 기존 MCP 연결은 외부 AI에서 JaNovel을 다시 연결해 이 작업을 골라야 쓸 수 있다. [MCP 권한](#janovel-mcp)

## Codex 기기 연결

`janovel.device.enabled`는 기본적으로 꺼져 있고 `local`과 테스트에서 켜진다. 운영은 공개 승인 전까지 꺼 둔다. 꺼져 있으면 `POST /oauth2/device_authorization`과 `/api/device/**`의 실제 요청은 404, `responder=codex` 전송은 400이다. 허용된 웹 출처의 API 사전 요청은 통과시킨다. 그래야 개인 설정에서 `GET /api/device/connections`의 404를 읽고 기기만 숨긴 채 MCP 연결 목록을 보여 줄 수 있다. [기기 등록과 실행](../connect/README.md) · [인가와 해제](../docs/planning/10-authentication-plan.md#내-pc의-codex-기기-인가)

문항과 경험 정리 대화의 `responder`는 `janovel`(기본) 또는 `codex`다. Codex는 별도 모델 선택 없이 PC에 저장 형식과 사실·보안 규칙, 작업별 자료를 보낸다. PC가 보낸 답과 거절 문구는 저장한다. JaNovel AI 호출 자리, 횟수 예약과 원가 기록은 쓰지 않는다. 분당 10회 제한은 공유한다.

기기는 `GET /api/device/requests`로 최대 25초 폴링하고 요청별 `/reply` 또는 `/fail`로 답한다. 마지막 폴링 후 35초 이내이거나 가져간 요청이 유효하면 온라인이다. 연결 목록의 `onlineForMs`는 온라인 상태가 만료되기까지 남은 시간이다. 웹은 최대 30초마다 상태를 확인한다. 기기 답은 서버에서 80초, 브라우저에서 88초 기다린다. 미연결은 503, 같은 기기가 답변 중이면 409, 시간 초과는 504다.

`janovel.device.max-polls`와 `janovel.device.max-waiting`은 서버당 각각 60, 40이며 합은 100 이하다. 기본 테스트에 포함되지 않는 `./gradlew deviceLoadTest`는 가짜 기기와 모델 대역으로 약 8분 동안 [응답 시간과 대기](../docs/planning/11-ai-experiments.md#기기-연결-부하)를 측정한다.

## 자소서 경험 배치

로그인한 사용자의 지원 건에만 적용한다. 공통 자소서는 제외한다.

- `GET /api/applications/{id}/experience-plan`은 전체 문항과 선택한 경험, 추천 근거, 배치 버전과 문항 묶음 버전을 반환한다. 저장하거나 건너뛰었거나 이미 작성한 글·스냅샷·제출본이 있으면 `started=true`다.
- 같은 주소로 `PUT`할 때는 두 버전과 문항 전체를 보낸다. 각 문항에 `questionId`, 경험의 `clientId` 배열인 `experienceIds`, 유지할 추천의 `recommendationId`를 보낸다. 빈 배열로 건너뛸 수 있다. 배치 또는 문항이 바뀌거나 경험·추천이 유효하지 않으면 `409 EXPERIENCE_PLAN_CONFLICT`로 거절한다.
- `POST /api/applications/{id}/experience-plan/recommendations`는 같은 요청 형식으로 비어 있는 문항의 추천만 받는다. 현재 공고와 일치하며 열람 가능한 분석과 내 AI 자료, 희망 직무, 전체 문항과 내 경험을 사용한다. 유효한 내 지원 전략이 있으면 방향·강점·보완점·자소서 조언도 참고한다. 경험 본문 합계가 10만 자 이하면 한 번에 검토한다. 넘으면 경험 단위로 나눠 검토한 뒤 각 묶음에서 추천한 후보를 비교한다. 최종 후보의 본문만으로도 10만 자를 넘으면 검증한 인용 구절로 비교한다. 전체 추천 자료가 JSON 기준 30만 자를 넘으면 호출하지 않고 `400 EXPERIENCE_PLAN_TOO_LONG`을 반환한다. 모델이 제안한 경험과 인용 구절을 확인하고 같은 지원 건에서 입력이 같으면 추천을 재사용한다. 추천이 없으면 빈 결과를 재사용한다. 제안이 모두 검증에 실패하면 저장하지 않고 `502 WRITING_CHAT_FAILED`를 반환한다. 저장 전에는 작성 화면에 반영하지 않는다. 저장된 추천도 분석 내용이나 열람 권한이 바뀌면 분석 인용과 추천 이유를 숨긴다.
- `OPENAI_API_KEY`가 필요하며 `OPENAI_PLANNER_MODEL` 기본값은 `gpt-6.3-astra`다. 추론 강도는 `high`다. 추천 한 건의 모델 호출 시간은 분할 검토와 최종 비교를 합쳐 50초로 제한한다. 추천 요청은 캐시를 포함해 사용자별 60초에 10회까지 허용하며 초안·대화 한도는 차감하지 않는다. 추천을 받을 수 없어도 직접 배치할 수 있다.

## AI 채팅

인증된 사용자는 모든 프로필에서 문항 대화와 계정의 경험 정리 대화를 조회·전송·삭제할 수 있다. 요청 도중 같은 대화를 지우면 서버는 늦은 응답을 저장하지 않고 `409 CHAT_CLEARED`를 반환한다. 이미 모델에 보낸 요청은 취소되지 않는다. 서버에 `OPENAI_API_KEY`가 있으면 OpenAI Responses API로 보낸다. 문항 대화와 경험 정리 대화의 모델 기본값은 `gpt-6.2-sol`이며 `OPENAI_WRITING_MODEL`로 지정한다. 초안과 피드백은 `gpt-6.3-astra`가 기본값이며 `OPENAI_DRAFT_MODEL`로 지정한다. 확인 질문의 답변 반영과 경험 추출은 문항 대화 기본 모델을, 맞춤법 검사는 `gpt-6-luna`를 쓴다. 추론 강도는 초안과 피드백에 `high`, 나머지 작업에 `medium`을 쓴다. 최대 출력은 8,000토큰이다. 고정 지시는 캐시되도록 입력의 첫 `developer` 메시지로 보낸다. 키가 없으면 `local` 프로필에서는 서버가 예시 답변을 생성해 저장하고 다른 프로필에서는 보내기에 503을 반환한다.

| 경로 | 동작 |
| --- | --- |
| `/api/questions/{questionId}/chat` | GET 최근 200개 메시지, POST 대화·초안·피드백·답변 반영·맞춤법·경험 추출 요청, DELETE 문항 대화 지우기 |
| `/api/experience-chat` | GET·POST·DELETE 경험 정리 대화 |
| `/api/chat-messages/{messageId}/experience-candidates` | POST 저장할 후보의 키 배열. 빈 배열은 넣지 않기 |

JaNovel AI의 문항 대화와 경험 정리 모두 `local` 프로필에서만 요청의 `model`로 모델을 선택할 수 있다. 허용값은 `gpt-6-luna`, `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.3-astra`다. 생략하거나 `local`이 꺼져 있거나 `prod`가 켜져 있으면 서버가 작업별 기본 모델을 쓴다. 허용 목록 밖의 값은 모든 환경에서 `400 INVALID_REQUEST`로 거절한다. 개인 한도는 모델을 바꿔도 합산하며 원가는 실제 사용한 모델의 단가로 호출마다 기록한다.

문항의 `kind=draft`에 글자 수 제한이 있으면 서버는 제한의 95%를 올림한 최소 글자 수(`draftMinChars`)를 JaNovel AI와 기기에 보낸다. 공백과 줄바꿈을 포함한 초안 본문 기준으로 생성 지시에만 적용한다. 미달해도 다시 호출하지 않고, 제한을 넘겨도 줄이지 않는다. 제한이 없으면 최소 글자 수를 보내지 않는다.

문항의 `kind=chat`에는 선택 필드 `action`을 보낼 수 있다. `feedback`(피드백·재검토), `answer`(확인 질문에 답변), `proofread`(맞춤법 검사), `extract`(경험 추출)는 `baseText`에 작성 중인 글, `source`에 `draft:server-version-{id}`를 전달한다. 본문·형식 오류는 400, 해당 문항 소유자의 버전이 아니면 404다. 네 작업 모두 문항 대화 횟수에 포함한다.

맞춤법 검사와 경험 추출에는 공고·문항 내용과 저장된 경험을 보내지 않는다. 맞춤법 검사는 대화 이력도 제외한다. 경험 추출에는 같은 버전의 최근 메시지 8개 중 사용자 메시지만 보낸다. 피드백 화면에서 보낸 답변은 함께 저장된 인용 구절과 AI 질문을 빼고 사용자가 입력한 답변만 보낸다. 추출 결과는 `experienceCandidates`로만 제안하며 서버가 `candidate`를 비운다. 저장할 후보 키를 선택해 전송할 때만 내 경험에 추가한다.

일반 문항 대화와 피드백, 확인 질문에 대한 답변 반영에는 [공통 첨삭 원칙](src/main/resources/prompts/writing-revision.md)을 쓴다. 일반 대화와 답변 반영에서 OpenAI는 수정할 원문과 대체 문구를 `changes`로 돌려준다. 서버는 각 원문의 위치를 요청 시점의 `baseText`에서 찾아 비교용 본문을 조립한다. 채팅 API와 DB에는 기존대로 전체 수정안을 `candidate`에 담고, 조언만 하면 비워 둔다. 후속 요청의 이전 대화에는 수정안의 바뀐 구절만 넣고, 지금 `baseText`와 비교해 구절마다 반영됨·미반영·판단 보류를 붙인다. 공백만 바뀐 구간은 빼고, 같은 표현이 여러 곳에 있으면 이웃 단어를 함께 보인다. 직전이 아닌 수정안이 모두 미반영이면 한 줄로 줄인다. 바뀐 부분이 1,500단어를 넘으면 상태 없이 공통된 앞뒤만 생략하고, 그래도 위치를 구분할 수 없으면 수정안 전문을 보낸다([ProposalHistory](src/main/java/com/janovel/domain/chat/app/ProposalHistory.java)).

[피드백 지시](src/main/resources/prompts/writing-feedback.md)는 해당 버전의 최근 초안, 그때 고른 경험, 이전 피드백과 당시 본문을 참고한다. 응답의 `feedback.points`는 구절·이유와 확인 질문 또는 수정 제안, 유지할 점을 담고 `feedback.checks`는 직전 보완 항목별 개선 여부를 담는다. V2 적용 후 새 서버로 전환한 다음 프론트를 배포한다.

- **부분 성공** 응답 형식과 내용이 유효하되 피드백 인용이나 수정 위치만 맞지 않으면 설명 글에 "본문에 표시할 수 없는 제안은 뺐어요."를 붙여 저장하고 개인 한도를 차감하지 않는다. 피드백은 인용 구절이 본문에 없거나 확인 질문·수정 제안의 구절이 여러 곳에 나올 때, 일반 대화와 답변 반영은 원문이 없거나 여러 곳에 나오거나 수정 범위가 겹칠 때 해당한다.
- **형식 오류** `502 WRITING_CHAT_FAILED`를 반환하며 대화 저장과 개인 한도 차감은 하지 않는다. 부분 성공으로 남길 설명 글이 NUL 제거 후 비어 있어도 이 오류를 반환한다.
  - 피드백은 필수 내용과 자료형, 항목 수(`points` 1~4개, `checks` 0~4개), 이전 보완 항목의 제목과 순서를 검사한다.
  - 수정안은 `changes`가 배열이고 `original`과 `replacement`가 NUL 없는 문자열이어야 한다. 빈 배열은 조언만 한 정상 답변이다. 구절을 바꾼 결과가 공백뿐이거나 비어 있거나 10만 자를 넘으면 거절한다.

서버는 응답에 사용한 모델 ID를 저장한다. `local`이 켜져 있고 `prod`가 꺼져 있을 때만 문항 대화와 경험 정리의 전송·재전송·조회 응답에 `model`을 포함한다. 사용자 메시지, 예시, 모델 기록이 없는 과거 답변에서는 이 필드를 생략한다. 같은 `clientId`로 재전송하면 첫 답변이 돌아오므로 로컬에서 다른 모델로 비교하려면 새 요청을 보낸다.

두 전송 경로를 합쳐 사용자당 최근 60초에 10회까지 받는다. JaNovel AI의 문항 대화·경험 정리·경험 배치·면접 예상 질문 생성·면접 키워드 추출은 두 서버가 공유하는 AI 호출 자리(`janovel.ai.concurrency.slots`, 기본 16개)를 쓴다. 만석이면 서버마다 `janovel.ai.concurrency.max-waiting`(기본 32건)까지 `janovel.ai.concurrency.wait`(기본 15초) 동안 기다릴 수 있다. 대기 한도를 넘으면 즉시 `503 AI_BUSY`를 반환한다. 대기 시간이 지나도 자리가 없거나 OpenAI가 요청 한도로 429를 보내도 같은 오류를 반환하고, 어느 경우에도 개인 한도를 차감하지 않는다. 크레딧·예산 소진(`insufficient_quota`) 429는 다시 보내도 풀리지 않으므로 `503 WRITING_CHAT_UNAVAILABLE`과 경고 로그로 구분한다.

서버 시작 시 자리 수는 1 이상, 대기 건수는 0 이상, 대기 시간은 0~15초인지 검사한다. 대기 건수나 시간이 0이면 빈 자리가 있을 때만 바로 실행한다. 채팅은 모델 응답 55초와 대기·저장을 합쳐 브라우저 제한 80초, 같은 요청의 중복 방지 시간 75초, 사용량 선점 만료 90초 안에 처리한다. 면접 키워드 추출은 모델 30초와 브라우저 50초, 면접 자료 조사와 예상 질문 생성은 단계마다 모델 75초와 브라우저 100초를 적용한다.

같은 대화에서는 사용자 메시지와 응답 한 쌍씩 저장한다. 경험 정리 응답에 표시할 답변이나 유효한 경험 후보가 모두 없으면 저장 전에 502를 반환한다. 성공 후 같은 `clientId`로 재시도하면 저장한 답을 반환한다. 자료는 서버가 읽고 현재 편집 중인 본문·버전 식별자는 브라우저에서 전달한다. JaNovel AI의 일반 문항 대화·초안·피드백·답변 반영에는 공통 지시 뒤에 [자소서 작성·첨삭 원칙](src/main/resources/prompts/essay-guide.md)을 붙인다. 내 경험 정리, 맞춤법 검사, 경험 추출에는 [각 작업의 지시](src/main/java/com/janovel/domain/chat/client/OpenAiChatModel.java)를 적용한다. [채팅 API](src/main/java/com/janovel/domain/chat/api) · [요청 제한](../docs/planning/13-request-limits.md)

### AI 요금제와 사용 횟수

운영자는 회원 관리에서 개별 회원의 요금제와 개인 한도를 바꾼다. 요금제 자체와 전체 이벤트는 PostgreSQL에서 관리한다. 지정하지 않은 사용자와 기간이 끝난 사용자는 `free`를 쓴다. 결제는 연결하지 않았고 `monthly_price_krw`는 임시 월 가격이다. 플랜별 모델은 같다.

| 시드 | 월 가격 | 하루 초안 | 하루 문항 대화·첨삭 | 하루 경험 정리 |
| --- | ---: | ---: | ---: | ---: |
| free | 0원 | 3 | 10 | 10 |
| light | 9,900원 | 7 | 30 | 30 |
| pro | 16,900원 | 15 | 70 | 70 |
| operator | 내부용 | 무제한 | 무제한 | 무제한 |

- 월 전체(`monthly_limit`), 월 초안(`monthly_draft_limit`), 하루 전체(`daily_limit`)는 처음에 모두 비워 둔다. 전체 한도에는 초안·문항 대화·경험 정리가 모두 들어간다. 각 기능의 하루 한도는 서로 독립적이다. 한도 열의 `NULL`은 무제한, 0은 사용 불가다.
- 개인 한도(`user_ai_plans`)는 각 항목에서 `NULL`이면 요금제 기본값, `-1`이면 무제한, 0 이상이면 입력한 횟수를 쓴다. 개인 설정은 그 요금제 지정에만 적용한다.
- 적용 시각은 시작 포함, 종료 제외다. 지정이 겹치면 유효한 행 중 가장 늦게 시작한 요금제를 쓴다. 각 열에서 개인 설정을 반영한 요금제와 진행 중인 모든 이벤트 중 가장 넉넉한 값을 적용한다. 이벤트에서 생략한 한도도 무제한이므로 일부만 늘릴 때는 나머지 한도에 0을 넣는다. 한도 변경과 이벤트 추가·삭제는 다음 요청에 반영된다. 이미 쓴 횟수는 유지된다.
- 한국 시간으로 요청을 확보한 날짜와 달에 집계한다. 서버가 정상 답변을 저장할 때만 횟수를 확정한다. 대화 삭제, 저장된 답변 재전송, 기기 연결 답변과 로컬 예시 응답으로 사용량이 바뀌지 않는다. 이전 버전의 호출 기록은 답변 저장 여부와 요청 키가 없어 개인 횟수로 소급하지 않는다.
- `429`는 월 전체 `AI_MONTHLY_LIMIT_EXCEEDED`, 월·하루 초안 `AI_DRAFT_LIMIT_EXCEEDED`, 하루 전체·첨삭·경험 정리 `AI_DAILY_LIMIT_EXCEEDED`로 구분한다. 분당 제한 `TOO_MANY_REQUESTS`는 별개다.

#### 회원 관리 API

모든 프로필에서 현재 `ADMIN` 역할이 필요하다. 개인 사용 횟수는 한국 날짜 기준으로 `ai_quota_requests`에서 확정한 요청과 만료 전 예약을 함께 센다. 비용 집계용 `ai_usage`와 구분한다.

- `GET /api/admin/members`는 회원 번호가 큰 순서로 20명씩 번호·이름·이메일(`items`)과 전체 회원 수(`total`)를 반환한다. 다음 목록은 `?before={nextBefore}`로 조회한다. 마지막 목록의 `nextBefore`는 `null`이다.
- `POST /api/admin/members/search`에 `{"query":"검색어"}`를 보낸다. 숫자만 입력하면 회원 번호로 찾고 그 외에는 이름과 이메일에서 대소문자를 구분하지 않고 최대 20명을 찾는다. 검색어는 URL에 넣지 않는다.
- `GET /api/admin/members/{id}/quota`는 현재 지정과 종료 시각(`endsAt`, 기한이 없으면 `null`), 선택 가능한 요금제, 개인 설정(`overrides`), 이벤트를 반영한 한도(`effective`), 사용량(`usage`)을 반환한다. 응답 본문의 `version`은 현재 지정 내용만 반영하고 미지정이면 `none`이다. 사용량과 이벤트는 별도로 바뀔 수 있어 `ETag`는 반환하지 않는다.
- `PUT /api/admin/members/{id}/quota`에 조회한 `version`을 `If-Match`로 보내고 `plan`과 `overrides` 여섯 항목을 모두 보낸다. 각 한도는 -1부터 2,147,483,647까지의 JSON 정수 또는 명시적인 `null`만 허용한다. 빈 문자열과 숫자 문자열은 400으로 거절한다.
  - 서버는 AI 사용 횟수를 확보할 때처럼 회원 행을 먼저 잠그고 현재 지정 행도 잠근다. 조회 당시와 지정 내용이 다르면 SQL로 기존 행의 요금제·개인 한도·적용 기간을 바꾼 경우에도 `409 MEMBER_QUOTA_CONFLICT`로 거절한다.
  - 새 지정에 변경한 운영자 번호와 기존 종료 시각을 기록한다. 향후 예약과 사용량, 계정 역할은 바꾸지 않는다.

#### SQL로 지정하기

다음 SQL의 이메일을 로그인한 계정으로 바꾼다. 반환된 행이 한 개인지 확인한다. `operator` 요금제는 AI 횟수에만 영향을 준다. [운영자 역할](#개선-요청)은 별도로 지정한다.

```sql
INSERT INTO user_ai_plans (user_id, plan)
SELECT id, 'operator' FROM users WHERE email = 'me@example.com'
RETURNING user_id, plan, starts_at;
```

새 요금제를 만들거나 한도를 바꾸는 예다. 요금제별 모델·추론 강도, 전용 기능과 고급 AI 한도는 [구독 결제 연동 단계](../docs/planning/13-request-limits.md#구독-결제-연동)에서 함께 구현한다.

```sql
INSERT INTO ai_plans (name, monthly_price_krw, monthly_limit, monthly_draft_limit,
                      daily_limit, daily_draft_limit, daily_chat_limit, daily_experience_limit)
VALUES ('season', 12900, 300, 60, 40, 8, 25, 20);

UPDATE ai_plans SET daily_chat_limit = 35 WHERE name = 'light';
```

아래 이벤트는 7일간 모든 개인 횟수 제한을 푼다. 조기 종료할 때는 삽입 결과의 번호로 해당 행만 지운다.

```sql
INSERT INTO ai_events (name, starts_at, ends_at)
VALUES ('모두 무제한', now(), now() + interval '168 hours')
RETURNING id, ends_at;

-- 위에서 받은 id가 123인 경우
DELETE FROM ai_events WHERE id = 123 AND name = '모두 무제한' RETURNING id;
```

### OpenAI 사용량과 원가

운영에서는 `infra/secrets/api.env`에 `OPENAI_API_KEY`를 넣고 [새 컨테이너로 전환](../infra/README.md#이후-전환과-복귀)한다. 파일 수정만으로 실행 중인 컨테이너의 환경 변수는 바뀌지 않는다. 서비스 전체의 일일 비용 한도는 없으며 요금제별 횟수와 분당 요청 제한은 적용한다.

문항 대화(`chat`), 초안(`draft`), 경험 정리(`experience`), 경험 배치(`planner`), 공고 추출(`posting`), 면접 답변 흐름 추출(`answerflow`), 면접 예상 질문(`interview`), 공고 인사이트(`insight`)에서 Responses API를 호출할 때마다 `ai_usage`에 한 행을 남긴다. 저장한 답변·공고 재사용, 로컬 예시 응답, 호출 전 거절은 제외한다. 같은 링크의 동시 요청은 실제 추출을 시작한 사용자에게만 기록한다.

- 요청한 모델·추론 강도, 사용자 번호, 기능, 호출 시작 시각(`called_at`), 소요 시간(`duration_ms`)과 API 상태를 기록한다. `completed`와 `incomplete` 모두 출력 검증 전에 기록을 요청한다. 연결 실패와 외부 인터럽트는 `failed`, 호출 제한 시간 초과와 HTTP 408·504는 `timeout`으로 남긴다. 응답에서 받지 못한 토큰 수는 `NULL`이다.
- [단가 설정](src/main/resources/application.yaml)의 `janovel.ai.prices`에 모델 ID별로 100만 토큰당 달러를 적는다. [표준 단가](https://developers.openai.com/api/docs/pricing)와 [공고 모델 단가](https://developers.openai.com/api/docs/models/gpt-5.4-mini)를 쓴다. 모델을 바꿀 때 단가도 등록한다. 입력이나 출력 토큰 수가 없거나 등록한 단가 중 일부라도 빠졌으면 원가만 `NULL`로 두고 받은 토큰 수는 기록한다.
- 입력 중 [캐시 읽기와 쓰기](https://developers.openai.com/api/docs/guides/prompt-caching)에 각각 해당 단가를 적용하고 나머지만 일반 입력으로 계산한다. GPT-6의 쓰기는 기본 30분 기준이다. 출력은 추론을 포함한 총량을 한 번만 계산한다. 호출별로 합산한 뒤 가장 가까운 정수 마이크로달러(`cost_microusd`, 1달러 = 100만 마이크로달러)로 반올림한다.
- [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna), [Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra), [Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol), [Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra)는 입력이 272,000토큰을 초과하면 요청 전체에 장문 단가를 적용한다. 모델별 `long-context` 설정에 따라 입력과 캐시는 2배, 출력은 1.5배다. 장문 기준은 응답의 실제 입력 토큰 수로 판단한다.
- 사용량 대기열·테이블·로그에는 요청·응답 본문, 공고·경험 내용을 남기지 않는다. 응답을 기다리는 중이나 기록 후에 계정을 삭제하면 사용자 번호만 비우고 원가는 보존한다.
- 서버마다 전용 스레드 하나가 최대 128건을 대기열에 받아 별도 트랜잭션으로 저장한다. 정산 SQL마다 제한 시간은 2초다. 대기열이 가득 차거나 저장이 실패하면 경고만 남기고 사용자에게 원래 결과를 돌려준다. 정상 종료 시 최대 5초간 남은 작업을 기다린다.
- 응답 직후에는 집계에 아직 반영되지 않은 호출이 있을 수 있다. 대기열 포화·저장 실패·프로세스 강제 종료로 누락된 기록은 자동 복구되지 않는다. [문항당 원가 측정](../docs/planning/05-local-agent-chat-review.md#실사용-전-확인)

## 스키마와 패키지

빈 PostgreSQL에는 Flyway가 [V1 초기 스키마](src/main/resources/db/migration/V1__initial_schema.sql), [V2 AI 기능](src/main/resources/db/migration/V2__ai_features.sql), [V3 대화 삭제 세대](src/main/resources/db/migration/V3__chat_generation.sql), [V4 운영자 역할과 개선 요청](src/main/resources/db/migration/V4__improvement_requests.sql), [V5 공고 인사이트](src/main/resources/db/migration/V5__posting_insights.sql), [V6 회원별 AI 한도](src/main/resources/db/migration/V6__member_ai_limits.sql), [V7 기기 연결](src/main/resources/db/migration/V7__device_connection.sql), [V8 면접 질문 회차](src/main/resources/db/migration/V8__interview_question_round.sql), [V9 기존 질문과 첫 면접 연결](src/main/resources/db/migration/V9__pin_existing_interview_questions.sql), [V10 경험 배치](src/main/resources/db/migration/V10__experience_plans.sql), [V11 내 지원 전략](src/main/resources/db/migration/V11__application_strategies.sql), [V12 전략 결과와 재조사 예약 분리](src/main/resources/db/migration/V12__strategy_refresh.sql), [V13 면접 이력서와 예상 질문 사용량](src/main/resources/db/migration/V13__interview_suggestions.sql), [V14 이력서 파일과 면접 조사](src/main/resources/db/migration/V14__resume_files_and_interview_research.sql), [V15 지원 건 포트폴리오](src/main/resources/db/migration/V15__application_portfolios.sql), [V16 포트폴리오 PDF 전용 전환](src/main/resources/db/migration/V16__portfolio_pdf_only.sql), [V17 포트폴리오 본문](src/main/resources/db/migration/V17__portfolio_text.sql)을 버전 순으로 적용한다. 기존 포트폴리오 링크가 있으면 V16은 데이터 보호를 위해 열을 삭제하기 전에 중단한다. V7은 기기 연결과 대기 요청을 저장하고 채팅 응답자로 `codex`를 허용한다. V10은 배치 버전·추천 근거·문항별 선택을 저장하고 `ai_usage.feature`에 `planner`를 허용한다. [DBML](../docs/planning/posting-reference-proposal.dbml)

V2는 AI 사용량·요금제·이벤트·개인 한도·비용 예약 테이블과 인덱스를 만든다. 기존 `chat_messages`의 모델·첨삭 열은 `NULL`로 두고 `interview_questions.answer_flow`에는 빈 배열을 넣는다. 면접 키워드 추출은 `ai_usage`에 `answerflow`로 기록한다. 이미 적용한 V2의 체크섬을 유지하기 위해 `ai_cost_reservations` 테이블은 남겨 두며 앱에서는 사용하지 않는다.

V5는 공고 인사이트의 테이블 세 개(`posting_insights`, `user_posting_insights`, `insight_starts`)를 더하고 `ai_usage.feature`가 `insight`를 허용하게 넓힌다. 기존 열은 바꾸지 않는다.

V3는 `users.experience_chat_generation`과 `essay_questions.chat_generation`을 0으로 초기화한다. 대화를 지울 때 해당 값을 1 올리고 답변 저장 직전 같은 행을 잠가 요청 당시 값과 비교한다.

운영에서는 `prod` 앱의 자동 마이그레이션을 끄고 [배포 절차](../infra/README.md#이후-전환과-복귀)에서 `--migrate`를 실행한다. 이전 서버가 새 열을 생략해도 저장할 수 있으므로 서버를 되돌릴 때도 적용한 마이그레이션을 유지한다. V6는 기존 요금제 지정의 개인 설정을 모두 비워 기존 한도를 유지한다.

개발 중 분리된 마이그레이션을 이미 적용한 DB는 통합 V2와 이력·체크섬이 다르다. 기존 DB와 Flyway 이력을 보존하고 새 DB에 전체 마이그레이션을 적용한다. 데이터가 필요하면 기존 열과 시퀀스만 복사하고 `flyway_schema_history`는 복사하지 않는다.

엔티티는 `com.janovel.domain` 아래에서 [사용자·OAuth 계정](src/main/java/com/janovel/domain/user/entity), [지원 건·공고 항목·전형](src/main/java/com/janovel/domain/application/entity), [자소서 문항·버전·스냅샷·제출본](src/main/java/com/janovel/domain/writing/entity)으로 나눈다. 계정별 지원 상태, 일정(`domain/schedule`), 면접 준비·녹음(`domain/interview`)은 엔티티 없이 JdbcClient로 다룬다.

## API 문서

서버를 실행하면 springdoc이 컨트롤러와 DTO에서 API 문서를 만든다. 별도의 명세 파일은 두지 않는다.

- Swagger UI: `http://127.0.0.1:8080/swagger-ui.html`에서 요청을 직접 보내 볼 수 있다.
- OpenAPI JSON: `http://127.0.0.1:8080/v3/api-docs`

지원 건 수정 API(기본 정보·상태·항목·전형·삭제)의 `If-Match`에는 목록·상세의 `version`이나 상세의 `ETag`를 보낸다. 최신 버전과 다르면 `409 APPLICATION_CONFLICT`다. 지원 건 문항 추가·수정·삭제·순서 변경 API에서는 상세 응답의 `questionSetVersion`을 보내며 버전이 다르면 `409 QUESTION_SET_CONFLICT`다. 성공 시 `ETag`에 각각의 새 버전이 오며 지원 건 삭제 응답에는 `ETag`가 없다. 두 API의 `If-Match`는 생략할 수 있다. 마지막으로 연 문항을 기억할 때는 버전을 올리지 않는다. [버전 확인](src/main/java/com/janovel/domain/application/app/ApplicationChanges.java)

새 API는 컨트롤러에 `@Tag`, `@Operation`, 성공·오류 `@ApiResponse`를 달고 요청·응답 DTO에 `@Schema`로 설명을 적는다. 일반 오류는 자동으로 `ErrorResponse` 형식으로 표시된다. 작성 중인 글 저장 충돌은 서버의 최신 글(`currentDraft`)이 포함된 `DraftConflictResponse`로 표시된다. 이름이 같은 중첩 DTO는 `@Schema(name = ...)`로 구분한다. Swagger는 업무 API의 인증 방식으로 `bearerJwt`를 표시한다. 배포 서버에는 RSA PKCS#8 서명 키를 `JANOVEL_AUTH_SIGNING_KEY`로 설정한다. 로컬에서 키가 비어 있으면 임시 서명 키를 사용한다. 배포하기 전에 Swagger UI를 끄도록 설정한다.

파일 업로드가 아닌 요청 본문은 2 MiB(2,097,152바이트)로 제한한다. 넘으면 인증 검사와 JSON 파싱 전에 `413 REQUEST_TOO_LARGE`로 거절한다. 파일 업로드는 11MB 제한을 따른다. [요청 크기 제한](src/main/java/com/janovel/global/web/RequestSizeLimitFilter.java)

### 요청 확인

컨트롤러의 요청과 응답은 `src/test/java/com/janovel/domain/*/api`의 `MockMvc` 테스트로 검증하며 `./gradlew test`로 실행한다. 새 API를 만들면 성공 응답, 주요 오류 응답과 사용자별 접근 차단을 같은 방식으로 추가한다. 외부 사이트나 모델에 의존하는 부분은 클라이언트를 목으로 바꿔 검증한다.

서버를 띄운 뒤 터미널에서 직접 호출해 볼 수도 있다. 업무 API에는 액세스 토큰이 필요하다. 로컬에서는 브라우저 개발자 도구에서 `/api/auth/refresh` 응답의 `accessToken`을 복사해 `ACCESS_TOKEN`에 넣는다.

```sh
curl --request POST 'http://127.0.0.1:8080/api/postings/import' \
  --header "Authorization: Bearer $ACCESS_TOKEN" \
  --header 'Content-Type: application/json' \
  --data-raw '{"url":"https://recruit.wanted.co.kr/wd/391542"}'
```

## 실행과 테스트

Gradle 빌드와 프로젝트 설정은 Groovy DSL로 관리한다. [build.gradle](build.gradle) · [settings.gradle](settings.gradle)

JDK 21과 실행 중인 Docker가 필요하다. 개발 DB는 [compose.yaml](compose.yaml)로 이 컴퓨터(`127.0.0.1`)에만 열리는 임의 포트에 뜬다. 파일 저장소 MinIO는 `127.0.0.1:9100`에 뜬다([파일 저장소](#파일-저장소)). 저장소 루트에서 다음과 같이 실행한다.

```sh
cd backend
./gradlew bootRun
```

로컬에서 `bootRun`을 실행하면 개발용 PostgreSQL과 MinIO 컨테이너를 시작한다. 백엔드를 종료해도 컨테이너는 계속 실행된다. 개발 DB 설정은 [Compose 파일](compose.yaml)에서 확인한다.

```sh
cd backend
./gradlew test
```

테스트는 Testcontainers로 별도 PostgreSQL과 MinIO를 시작해 마이그레이션, 전형 순서·삭제, 계정별 상태와 지원 건 이동, 자소서 이력의 키 매핑, 녹음 업로드·서명 주소·삭제 정리를 확인한다. [스키마 테스트](src/test/java/com/janovel/InitialSchemaTests.java) · [자소서 이력 매핑 테스트](src/test/java/com/janovel/AdditionalEntityMappingsTests.java) · [컨테이너 설정](src/test/java/com/janovel/TestcontainersConfiguration.java)
