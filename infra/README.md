# JaNovel 개인 서버 운영

프론트는 [Cloudflare Pages](../frontend/README.md)에서 빌드한다. `janovel.o-r.kr`은 Pages의 사용자 지정 도메인에, `api.janovel.o-r.kr`은 홈서버에 연결한다. Google에는 API의 `/login/oauth2/code/google`을 등록한다. 백엔드와 PostgreSQL 17은 호스트 포트를 열지 않는다. API를 이전할 때는 [이전 계획](../docs/superpowers/specs/2026-12-13-janovel-deployment-design.md)을 따른다.

## 최초 설치

관리자만 접근할 수 있는 Linux 호스트에 Docker와 Compose v2.39 이상, Python 3을 준비한다. 홈서버의 작업 디렉터리는 `/srv/janovel`이며 소유자만 접근한다. 이곳에 이 디렉터리의 Compose 파일, 스크립트, DB 초기화 파일, 프록시와 백업 구성을 설치한다. 기존 `secrets`, `state`, `backup-status`와 DB 볼륨을 다른 호스트에서 덮어쓰지 않는다.

1. 외부 네트워크 `janovel_proxy_net`을 만들고 전용 프록시와 공용 게이트웨이만 연결한다. `state/slot.conf`에 `set $slot maintenance;`를 둔다. Compose 명령은 전용 디렉터리에서 실행한다. `docker compose up -d --no-deps proxy`로 프록시만 올린다.
2. 공용 게이트웨이의 기존 인증서 발급 절차로 API 인증서를 발급한다. `gateway/install.sh`는 기준 커밋과 파일 해시가 맞는 첫 연결 때만 실행한다. 기존 원본과 적용본은 `/srv/gateway/rollback` 아래에 남긴다. 기존 서비스가 정상이고 새 주소가 503으로 응답해야 한다. 이후 앱 배포에서는 공용 게이트웨이를 수정하지 않는다.
3. Mac의 저장소 루트에서 다음 두 명령을 각각 실행한다. 로컬 Google 클라이언트에 운영 콜백이 등록돼 있을 때 첫 옵션을 쓴다. 운영 R2는 비공개 `janovel-prod` 버킷으로 제한한다. 두 번째 명령은 운영 버킷 읽기 전용 키, 다른 계정의 백업 버킷과 키, 호스트 밖에도 보관할 32자 이상 복구 암호를 받는다. 다른 S3 호환 목적지는 [백업 가이드](backup/README.md)에 따라 별도로 설정한다.

```sh
python3 infra/setup.py homeserver_from_cafe --reuse-google
python3 infra/setup.py homeserver_from_cafe --backup
```

입력은 숨기고 기존 파일은 덮어쓰지 않는다. `secrets`는 0700, 내부 파일은 0600을 유지한다. 앱과 백업에 서로 다른 권한을 준다. 백업 기록 디렉터리 `backup-status`는 UID 1000이 쓸 수 있어야 한다. 운영 키와 서명 키는 CI, 프론트, Git, 명령행 인자에 넣지 않는다. 비밀값을 포함하는 Compose 설정과 컨테이너 환경 변수 전체를 로그에 남기지 않는다.

## 자동 배포

[릴리스 작업](../.github/workflows/release.yml)은 검증한 JAR을 해시로 대조해 main에서 GHCR에 발행한 뒤 `deploy` 작업에서 홈서버 API를 전환한다. `deploy`는 `main`에서만 쓸 수 있게 제한한 `production` 환경의 비밀값 `HOME_SERVER_HOST`, `HOME_SERVER_PORT`, `HOME_SERVER_USER`, `HOME_SERVER_SSH_KEY`, `HOME_SERVER_KNOWN_HOSTS`로 접속해 이미지 참조 한 줄만 보낸다. 그사이 `main`이 다음 커밋으로 넘어갔으면 배포를 건너뛴다. 홈서버 sshd가 동시 접속 제한으로 연결을 끊어 `ssh`가 255로 끝나면 10초 간격으로 6번까지 다시 접속한다. 서버 스크립트가 거부한 경우는 다시 시도하지 않는다.

배포는 `docker` 그룹에 없는 전용 계정 `janovel-deploy`로 접속한다. 관리자가 서버에서 `sudo bash deploy-user.sh <배포 공개키 파일>`을 한 번 실행하면 [설정 스크립트](deploy-user.sh)가 계정을 만들고, root 소유의 `authorized_keys`에 `restrict`와 강제 명령을 붙여 키를 등록한다. 이 계정은 sudo로 관리자 계정 권한의 `/srv/janovel/auto-deploy.sh`만 실행할 수 있다. `HOME_SERVER_USER`는 `janovel-deploy`다. [자동 배포 스크립트](auto_deploy.py)는 GHCR 다이제스트 참조만 받고 한 번에 하나만 실행한다. 중단된 전환이 남아 있거나 활성 이미지보다 먼저 만든 이미지면 거부하고, 활성 슬롯에 기록된 이미지와 같으면 그대로 끝낸다. 직전 전환 뒤 10분이 지나지 않았으면 기다린다. 현재 릴리스와 맞는 50분 이내 백업이 없으면 백업을 한 번 실행한 뒤 이미지 ID를 승인하고 `deploy.sh`를 실행한다. 자식 명령은 SSH 입출력을 쓰지 않아 연결이 끊겨도 이어지며, 전체 출력은 `state/auto-deploy.log`에만 남기고 공개 Actions 로그에는 결과 요약만 보낸다. 이 두 파일은 CI가 갱신하지 않으므로 바꾸면 관리자가 `/srv/janovel`에 다시 설치한다.

## 이미지 승인과 최초 기동

자동 배포를 쓸 수 없거나 최초 설치·복구 때는 관리자가 직접 승인한다. 관리자가 빌드 출처와 커밋을 확인한다. 저장소 접근 권한과 Docker 인증을 갖춘 관리자 단말에서 아래의 `IMAGE`는 작업 요약에 나온 전체 `ghcr.io/lunarbae628/janovel@sha256:…`로 지정한다.

```sh
gh attestation verify "oci://$IMAGE" --repo lunarbae628/JaNovel \
  --signer-workflow lunarbae628/JaNovel/.github/workflows/release.yml --source-digest "$COMMIT"
```

서버에서 동일한 참조로 `docker pull "$IMAGE"`를 실행한다. 첫 설치 시 직접 빌드한다면 검증한 JAR의 SHA-256을 대조하고 고정된 Dockerfile로 빌드한 `janovel:<JAR SHA-256>`을 사용한다. 운영 호스트에 배포 권한이 있는 관리자가 해당 이미지 ID를 승인한다. 빌드 작업은 서버에 접속하지 않고, 배포 작업만 강제 명령 키를 쓴다.

```sh
cd /srv/janovel
umask 077
docker image inspect -f '{{.Id}}' "$IMAGE" > state/approved-image
./deploy.sh "$IMAGE"
```

최초 실행은 PostgreSQL 역할을 만들고 이미지에 포함된 Flyway 마이그레이션을 순서대로 적용한다. 후보의 준비 상태와 비공개 저장소의 임시 객체 쓰기, 서명 조회, 삭제를 확인한다. 최근 백업이 없다는 메시지로 종료하면 외부는 아직 점검 상태다. [최초 백업](backup/README.md#실행과-보존)을 실행하고 복구 검증 후 같은 명령을 다시 실행한다. 현재 DB와 버킷, 릴리스가 일치하고 원본 시각이 한 시간 이내인 백업만 인정한다. `backup.ok`를 수동으로 만들지 않는다.

## 이후 전환과 복귀

- 처음 적용된 V1을 보존한다. 이후 마이그레이션은 이전 앱과도 호환되도록 새 파일에 추가한다. 새 이미지를 승인한 뒤 같은 명령으로 비활성 서버를 준비한다. 전환 전에는 현재 릴리스의 최신 백업이 필요하다.
- 새 후보가 통과하면 전용 nginx 설정을 검사하고 다시 읽는다. 이전 서버는 계속 둔다. 10분 동안 해당 서버를 덮어쓰지 않는다. 복귀는 `./deploy.sh rollback`으로 한다. DB 변경을 되돌리지 않으므로 구버전에서도 새 데이터를 읽을 수 있어야 한다.
- 전환 도중 종료돼 `state/switching`이 남으면 `./deploy.sh recover`를 실행한다. 첫 전환은 검증된 첫 후보를 다시 확인해 완료한다. 이후 전환은 마지막 정상 서버로 복귀한다. 기존 데이터가 있는 새 호스트에서는 [복구 절차](backup/README.md)를 따른다.
- 공개 전에 실제 도메인에서 Google 로그인·갱신·로그아웃, 조건부 저장, 녹음과 이미지 조회를 확인한다. 운영 프록시는 개발 로그인, API 문서와 관리 경로를 열지 않는다. 외부 알림과 인증서 갱신, 오류율, 저장 결과와 이전 서버 요청 종료를 관찰한다. 한 호스트의 정전이나 회선 장애에는 두 서버가 함께 중단된다.
- [전용 프록시](nginx/nginx.conf)에서 MCP 연결에 필요한 두 메타데이터 경로와 `/mcp`, OAuth 등록·인가·토큰 교환, 앱 확인·승인·연결 관리만 허용한다. [연결 설정](../backend/README.md#연결-설정)의 주소 두 개가 200으로 응답하고 인증하지 않은 `POST /mcp`가 401과 메타데이터 주소를 반환하는지 확인한다. 토큰 갱신과 작업별 권한은 [실계정 검증 기록](../docs/planning/11-ai-experiments.md#a4a5-janovel-mcp-실계정-검증)을 참고한다.

## 격리 검증

저장소 루트에서 실행한다. 테스트 DB, 임시 TLS MinIO, restic 저장소는 해당 테스트에서만 만들고 종료할 때 정리한다. 게이트웨이 시험에는 인접한 기준 저장소가 필요하다.

```sh
npm --prefix frontend test
VITE_API_BASE_URL=https://api.janovel.o-r.kr npm --prefix frontend run build
(cd backend && ./gradlew test bootJar)
python3 infra/tests/production.py
python3 infra/tests/workflow.py
bash infra/tests/gateway.sh ../home-gateway
bash infra/backup/test.sh
docker build -t janovel:trial backend
bash infra/tests/smoke.sh
```

Chromium의 격리 설정은 [Playwright v1.65.1](https://github.com/microsoft/playwright/blob/v1.65.1/utils/docker/seccomp_profile.json)의 프로필에 사용자 네임스페이스 안에서 필요한 chroot를 허용했다. 컨테이너의 Linux capability는 모두 내린다. [라이선스](PLAYWRIGHT-LICENSE)
