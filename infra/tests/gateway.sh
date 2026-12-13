#!/usr/bin/env bash
set -euo pipefail
base=$(cd "$(dirname "$0")/.." && pwd)
gateway=${1:?기존 gateway 저장소 경로}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/{nginx/conf.d,scripts}
cp "$gateway/nginx/nginx.conf" "$work/nginx/"
cp "$gateway/scripts/cert_renew.sh" "$work/scripts/"
cp "$gateway/docker-compose.yml" "$work/"
[[ -s "$base/gateway/prepare.py" ]] || { echo "게이트웨이 구성 생성기 누락"; exit 1; }
python3 "$base/gateway/prepare.py" "$work"
python3 "$base/gateway/prepare.py" "$work"
[[ $(grep -c janovel.conf "$work/nginx/nginx.conf") == 1 ]]
grep -v 'include /etc/nginx/conf.d/janovel.conf;' "$work/nginx/nginx.conf" | cmp - "$gateway/nginx/nginx.conf"
grep -q 'api.janovel.o-r.kr:443' "$work/scripts/cert_renew.sh"
grep -q 'janovel_proxy_net' "$work/docker-compose.yml"
docker compose -f "$work/docker-compose.yml" config -q
grep -Fq 'proxy_set_header X-Forwarded-For $remote_addr;' "$work/nginx/conf.d/janovel.conf"
! grep -q 'proxy_add_x_forwarded_for' "$work/nginx/conf.d/janovel.conf"
echo '기존 경로 보존 및 재적용 통과'
