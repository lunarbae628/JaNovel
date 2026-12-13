#!/usr/bin/env bash
# 기존 gateway-nginx를 다시 만들지 않고, nginx -t와 양쪽 헬스 검사 사이에서만 반영한다.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
cd /srv/gateway
[[ $(git rev-parse --short=7 HEAD) == 28f4cc8 ]] || { echo '공유 게이트웨이 기준 커밋 변경. 재검토 필요'; exit 1; }
exec 9>/srv/janovel/gateway.lock
flock -n 9
check() {
    for app in docsa devchat; do
        curl -fsS --connect-timeout 4 --max-time 8 --resolve "api.$app.o-r.kr:443:127.0.0.1" \
          "https://api.$app.o-r.kr/actuator/health" |
          python3 -c 'import sys,json; sys.exit(json.load(sys.stdin)["status"] != "UP")' || return 1
    done
}
check
docker exec gateway-nginx nginx -t
[[ ! -e nginx/conf.d/janovel.conf ]]
sha256sum --check <<'EOF'
a60c8200754ae2e7ac1f202ef1eaa907064021d92c185e0d9a3c3abb8d3eaa3f  docker-compose.yml
c1b4246e2dc11a0cbd727ded1fdafd0b4e7e6a6b9d71ac867be8792db48e36e6  nginx/nginx.conf
d0e2cfd59c0d41b88791c6f38c7503d314e1974ac081bfc4f1bb94d709a8c5cc  scripts/cert_renew.sh
EOF
! docker ps --format '{{.Names}}' | grep -q 'certbot-run-' || exit 1
base=$(mktemp -d /srv/gateway/rollback/janovel.XXXXXXXX)
for dir in before after; do
    mkdir -p "$base/$dir"/{nginx/conf.d,scripts}
    cp -p nginx/nginx.conf "$base/$dir/nginx/"
    cp -p scripts/cert_renew.sh "$base/$dir/scripts/"
    cp -p docker-compose.yml "$base/$dir/"
done
python3 "$here/prepare.py" "$base/after"
docker compose -f "$base/after/docker-compose.yml" config -q
bash -n "$base/after/scripts/cert_renew.sh"
docker network inspect janovel_proxy_net >/dev/null
docker exec gateway-nginx test -s /etc/letsencrypt/live/api.janovel.o-r.kr/fullchain.pem
echo "복구 기준 $base/before"
attached=0
apply() {
    for path in docker-compose.yml scripts/cert_renew.sh nginx/nginx.conf; do
        # 공유 컨테이너의 단일 파일 바인드 마운트 inode를 유지한다.
        cat "$base/$1/$path" > "$path" || return 1
    done
}
restore() {
    trap - EXIT
    set +e
    apply before
    docker exec gateway-nginx nginx -t && docker exec gateway-nginx nginx -s reload
    rm -f nginx/conf.d/janovel.conf
    if [[ $attached == 1 ]]; then docker network disconnect janovel_proxy_net gateway-nginx; fi
    check
    exit 1
}
trap restore EXIT
if ! docker inspect gateway-nginx --format '{{json .NetworkSettings.Networks}}' | grep -q '"janovel_proxy_net"'; then
    docker network connect janovel_proxy_net gateway-nginx
    attached=1
fi
cp "$base/after/nginx/conf.d/janovel.conf" nginx/conf.d/
apply after
bash tests/nginx_contract_test.sh
docker exec gateway-nginx nginx -t
docker exec gateway-nginx nginx -s reload
sleep 2
check
[[ $(curl -sS -o /dev/null --resolve api.janovel.o-r.kr:443:127.0.0.1 --max-time 6 \
     -w '%{http_code}' https://api.janovel.o-r.kr/actuator/health) == 503 ]]
trap - EXIT
echo '공유 게이트웨이와 기존 서비스 확인 완료'
