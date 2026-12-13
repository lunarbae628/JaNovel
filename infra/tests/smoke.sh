#!/usr/bin/env bash
# 운영 파일/DB에 연결하지 않고 실제 Docker 이미지의 양방향 전환을 검사한다.
set -euo pipefail
export COMPOSE_PROJECT_NAME="janovelverify$$"
export JANOVEL_GATEWAY_NETWORK="${COMPOSE_PROJECT_NAME}_gateway"
export BLUE_IMAGE=janovel:trial GREEN_IMAGE=janovel:trial RELEASE_IMAGE=janovel:trial
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
cp -R "$root"/{setup.py,db,nginx,chromium-seccomp.json,deploy.py,deploy.sh,compose.yaml} "$work/"
cd "$work"
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_ENV_FILES
cleanup() {
    docker compose --profile '*' down -v --remove-orphans >/dev/null || true
    docker network rm "$JANOVEL_GATEWAY_NETWORK" >/dev/null || true
    rm -rf "$work"
}
trap cleanup EXIT
python3 - <<'PY'
import os
from pathlib import Path
from setup import build_secrets
os.umask(0o077)
root = Path("secrets")
root.mkdir()
for k, v in build_secrets(email="tester@example.org", google_id="test.apps.googleusercontent.com",
                          google_secret="disabled", access="trialuser", secret="localtestsecret",
                          endpoint="https://"+"0"*32+".r2.cloudflarestorage.com",bucket="janovel-test").items():
    (root/k).write_text(v.replace("0"*32+".r2.cloudflarestorage.com", "storage.test"))
PY
docker network create --internal "$JANOVEL_GATEWAY_NETWORK" >/dev/null
export TEST_DIR="$root/tests"
mkdir certs
cat > ssl.cnf <<'EOF'
[req]
distinguished_name=dn
prompt=no
x509_extensions=extensions
[dn]
CN=storage.test
[extensions]
subjectAltName=DNS:storage.test
EOF
openssl req -x509 -newkey rsa:2048 -nodes -keyout certs/private.key -out certs/public.crt \
    -days 1 -config ssl.cnf 2>/dev/null
keytool -importcert -noprompt -file certs/public.crt -keystore certs/trust.p12 -storepass changeit
# 일회용 시험 인증서다. 상위 임시 디렉터리는 0700이다.
chmod 644 certs/public.crt certs/trust.p12 certs/private.key
cat > compose.override.yaml <<'EOF'
x-trust: &trust
  volumes: ["./certs/trust.p12:/app/trust.p12:ro"]
  environment:
    JAVA_TOOL_OPTIONS: "-Djavax.net.ssl.trustStore=/app/trust.p12 -Djavax.net.ssl.trustStorePassword=changeit"
services:
  blue: *trust
  green: *trust
  fixture-store:
    image: chainguard/minio@sha256:8f5871e8b468f4495c6c25abd7823e8b41dd8e74eb3c6befc0447a22bcb24ad5
    tmpfs: ["/data:rw,uid=65532,gid=65532,size=512m"]
    environment:
      MINIO_ROOT_USER: trialuser
      MINIO_ROOT_PASSWORD: localtestsecret
    command: ["server","/data","--address",":443","--certs-dir","/certs"]
    volumes: ["./certs:/certs:ro"]
    networks:
      app:
        aliases: [storage.test]
EOF
docker compose up -d fixture-store
bash "$root/tests/release.sh"
bash "$root/tests/maintenance.sh"
bash "$root/tests/proxy.sh"
docker compose exec -T blue sh -c '/ms-playwright/chromium_headless_shell-*/chrome*/chrome-headless-shell --disable-gpu --dump-dom about:blank' | grep -q '<html>'
