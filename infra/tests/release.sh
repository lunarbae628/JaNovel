#!/usr/bin/env bash
# 기존 데이터가 없는 독립 Compose 프로젝트에서만 실행한다.
set -euo pipefail
[[ ${COMPOSE_PROJECT_NAME:-} == janovelverify* ]]
[[ -x ./deploy.sh ]] || { echo '배포 스크립트 누락'; exit 1; }
slot() { docker compose exec -T proxy wget -qO- http://127.0.0.1:8081/slot; }
test ! -f state/release
mkdir -p state backup-status
docker image inspect -f '{{.Id}}' janovel:trial > state/approved-image
receipt() {
    identity=$(docker compose exec -T postgres psql -AtU postgres -d janovel -c \
        "SELECT system_identifier::text || ':' || oid::text FROM pg_control_system(), pg_database WHERE datname=current_database()")
    python3 - "$identity" <<'PY'
import hashlib, json, sys, time
from pathlib import Path
Path("backup-status/backup.ok").write_text(json.dumps(dict(source_epoch=int(time.time()),
    source_bucket="janovel-test", database=sys.argv[1], release="janovel:trial",
    endpoint_hash=hashlib.sha256(b"https://storage.test").hexdigest())))
PY
}
if ./deploy.sh janovel:trial; then echo '최초 백업 전 공개됨'; exit 1; fi
test "$(slot)" = maintenance
test "$(cat state/release)" = janovel:trial
receipt
./deploy.sh janovel:trial
test "$(slot)" = blue
rm backup-status/backup.ok
if ./deploy.sh janovel:trial; then echo '최근 백업 없이 배포됨'; exit 1; fi
python3 "$TEST_DIR/flow.py" start
receipt
# 최초 전환 직후 프로세스가 종료되고 이미 사용자가 로그인한 상태를 재현한다.
echo initial > state/switching
rm state/active
./deploy.sh recover
test "$(cat state/active)" = blue
test "$(slot)" = blue
if ./deploy.sh janovel:missing; then echo '없는 이미지로 배포됨'; exit 1; fi
test "$(slot)" = blue
./deploy.sh janovel:trial
test "$(slot)" = green
python3 "$TEST_DIR/flow.py" finish
./deploy.sh rollback
test "$(slot)" = blue
./deploy.sh rollback
test "$(slot)" = green
echo '빈 환경 기동, 백업 지연, 잘못된 후보, 전환과 양방향 복귀 통과'
