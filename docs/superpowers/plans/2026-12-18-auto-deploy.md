# main 푸시 후 API 자동 배포 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `main` 푸시의 `publish` 성공 뒤 Actions가 홈서버에 SSH로 이미지 참조만 보내고, 서버의 강제 명령 스크립트가 검증·대기·백업 후 `deploy.sh`로 전환한다.

**Architecture:** 서버 쪽은 `infra/auto_deploy.py`(로직)와 `infra/auto-deploy.sh`(진입점)로, `deploy.py`의 `read`와 상태 파일을 재사용한다. CI 쪽은 `release.yml`에 `deploy` 작업을 추가하고 `publish`가 이미지 참조를 출력한다. 서버 설치·키 등록·비밀값 등록은 마지막 운영 작업으로 분리한다.

**Tech Stack:** Python 3 표준 라이브러리, Bash, GitHub Actions, OpenSSH `authorized_keys` 강제 명령.

**Spec:** `docs/superpowers/specs/2026-12-18-auto-deploy-design.md`

## Global Constraints

- 이미지 참조는 `ghcr.io/lunarbae628/janovel@sha256:[a-f0-9]{64}`만 받는다.
- 관찰 시간은 `deploy.py`와 같은 600초, 백업 재실행 기준은 50분(3000초)이다.
- 백업 명령은 `docker compose -f compose.yaml -f backup/compose.yaml run --rm --no-deps backup once`이다.
- 비밀값 이름: `HOME_SERVER_HOST`, `HOME_SERVER_PORT`, `HOME_SERVER_USER`, `HOME_SERVER_SSH_KEY`, `HOME_SERVER_KNOWN_HOSTS`. 환경 이름은 `production`.
- 모든 `uses:`는 40자리 커밋 해시로 고정한다. `deploy` 작업은 저장소를 체크아웃하지 않는다.
- Python 테스트는 `unittest`, 테스트 이름에 의도를 드러낸다.

## Review Focus

- SSH가 배포 도중 끊김 → 전환이 끝까지 진행되고 로그가 남는다. (Task 1 `test_ignores_hangup_and_logs_to_file`)
- 같은 이미지를 다시 실행(Actions 재실행) → 전환 없이 성공. (Task 1 `test_same_image_is_noop`)
- 백업을 돌렸는데도 표식이 맞지 않음 → 배포하지 않고 실패. (Task 1 `test_fails_when_backup_still_stale`)
- `SSH_ORIGINAL_COMMAND`에 셸 문자나 다른 저장소 이미지 → 거부. (Task 1 `test_rejects_other_images`)
- `publish`가 PR이나 다른 브랜치에서 실행 → `deploy`가 생기지 않는다. (Task 2 `test_deploy_only_on_main`)

---

### Task 1: 서버 자동 배포 스크립트

**Files:**
- Create: `infra/auto_deploy.py`, `infra/auto-deploy.sh`
- Test: `infra/tests/auto_deploy.py`
- Modify: `.github/workflows/release.yml` (검증 단계에 `python3 infra/tests/auto_deploy.py` 추가)

**Interfaces:**
- Consumes: `deploy.read(name, default="")`, 상태 파일 `active`, `<slot>.id`, `since`, `release`, `backup-status/backup.ok`
- Produces: `parse_image(raw: str) -> str`, `observation_wait(since: int, now: float) -> float`, `needs_backup(marker: dict | None, release: str, now: float) -> bool`, `main(raw: str) -> int`. 진입점 `auto-deploy.sh`는 `SSH_ORIGINAL_COMMAND`를 `main`에 넘긴다.

- [ ] **Step 1: 실패하는 테스트 작성** — `parse_image`: 유효 참조 통과, `janovel:trial`·다른 소유자·`; rm`·앞뒤 공백 외 문자 거부(`SystemExit`). `observation_wait(since=1000, now=1300) == 300`, `now=1700`이면 0. `needs_backup`: 표식 없음·릴리스 다름·3001초 경과면 True, 같은 릴리스 100초 경과면 False. `main`은 `subprocess.run`·`deploy.read`를 패치해 (a) 활성 슬롯 ID와 같으면 `deploy.sh`를 호출하지 않고 0, (b) 백업 후에도 `needs_backup`이 True면 `deploy.sh` 없이 1, (c) 정상 경로에서 `approved-image` 기록 → `deploy.sh <image>` 순으로 호출하고 `SIGHUP`이 `SIG_IGN`이며 출력이 로그 파일로 간다.
- [ ] **Step 2: 실행해 실패 확인** — `python3 infra/tests/auto_deploy.py` → `ModuleNotFoundError: auto_deploy`
- [ ] **Step 3: 구현** — `main` 순서: SIGHUP 무시 → `parse_image` → `state/auto-deploy.lock` 차단 잠금 → `docker pull` → 이미지 ID가 활성 슬롯 ID면 종료 → `observation_wait`만큼 대기 → `needs_backup`이면 백업 1회 후 재검사 → `state/approved-image` 저장(0600) → `./deploy.sh image`를 `state/auto-deploy.log`로 실행 → 로그를 출력하고 종료 코드 반환. 출력은 `BrokenPipeError`/`OSError`를 무시하는 `say()`로 한다. `auto-deploy.sh`는 `deploy.sh`와 같은 형태로 `cd`, `umask 077`, `exec python3 auto_deploy.py "${SSH_ORIGINAL_COMMAND:-${1:-}}"`.
- [ ] **Step 4: 통과 확인** — `python3 infra/tests/auto_deploy.py` 와 `python3 infra/tests/production.py` 모두 OK
- [ ] **Step 5: 커밋** — `feat: 홈서버 자동 배포 진입 스크립트 추가`

### Task 2: Actions `deploy` 작업

**Files:**
- Modify: `.github/workflows/release.yml`, `infra/tests/workflow.py`

**Interfaces:**
- Consumes: 서버 강제 명령이 받는 이미지 참조 한 줄(Task 1)
- Produces: `publish.outputs.image` = `ghcr.io/lunarbae628/janovel@<digest>`

- [ ] **Step 1: 실패하는 테스트 작성** — `test_deploy_only_on_main`: `deploy` 작업이 있고 `needs: publish`, `environment: production`, 조건에 `refs/heads/main`과 `pull_request` 제외. `test_deploy_sends_only_image`: `deploy` 블록에 `actions/checkout`이 없고 ssh 명령 끝 인자가 `"$IMAGE"`이며 `BatchMode=yes`, `IdentitiesOnly=yes`, `StrictHostKeyChecking=yes`를 쓴다. 기존 `SSH_PRIVATE_KEY` 금지 검사는 유지하고 다섯 비밀값 이름을 확인한다.
- [ ] **Step 2: 실패 확인** — `python3 infra/tests/workflow.py` → FAIL(`deploy` 없음)
- [ ] **Step 3: 구현** — `publish`에 `outputs: image: ghcr.io/lunarbae628/janovel@${{ steps.image.outputs.digest }}`. `deploy`: `timeout-minutes: 45`, `permissions: {}`, 키·known_hosts를 `$RUNNER_TEMP`에 0600으로 쓰고 `ssh -p "$HOME_SERVER_PORT" ... "$HOME_SERVER_USER@$HOME_SERVER_HOST" "$IMAGE"`.
- [ ] **Step 4: 통과 확인** — `python3 infra/tests/workflow.py` OK
- [ ] **Step 5: 커밋** — `feat: main 푸시 후 홈서버 API 자동 배포`

### Task 3: 문서와 의사결정 기록

**Files:**
- Modify: `infra/README.md`(이미지 승인 절차에 자동 배포·서버 설치·키 등록 추가, 수동 절차는 예외용으로 유지), `docs/superpowers/specs/2026-12-13-janovel-deployment-design.md`(“자동 빌드에 서버 접속 권한을 주지 않는다”를 강제 명령 키로 갱신, 수정일·판 번호), `docs/DECISION_LOG.md`(AI 제안 조정: Tailscale 제안 → 기존 공인 SSH + 강제 명령 키)

- [ ] **Step 1:** `git grep -nE "서버 접속 권한|approved-image|deploy.sh|자동 배포"`로 관련 문장을 모두 찾아 고친다.
- [ ] **Step 2:** 세 테스트(`production.py`, `workflow.py`, `auto_deploy.py`) 재실행 OK
- [ ] **Step 3: 커밋** — `docs: API 자동 배포 절차와 결정 기록`

### Task 4: 서버 설치와 비밀값 (운영)

- [ ] **Step 1:** 이 맥에서 배포 전용 키 생성(`_workspace/deploy-key/`, 비밀번호 없음, 주석 `janovel-github-deploy`).
- [ ] **Step 2:** LAN으로 `auto_deploy.py`, `auto-deploy.sh`를 `/srv/janovel`에 설치(0700)하고 `authorized_keys`에 `command="/srv/janovel/auto-deploy.sh",restrict <공개키>` 추가. 키로 `janovel:trial`을 보내 거부되는지, 셸 요청이 거부되는지 확인.
- [ ] **Step 3:** 서버 호스트 키로 `[공인IP]:10022` 형식의 known_hosts 생성.
- [ ] **Step 4:** 사용자가 `production` 환경과 비밀값 5개를 등록(완료 보고에 명령 제공) 후 로컬 개인키 삭제.
- [ ] **Step 5:** 병합·푸시 후 Actions `deploy` 성공과 활성 슬롯 이미지가 새 다이제스트인지 확인.
