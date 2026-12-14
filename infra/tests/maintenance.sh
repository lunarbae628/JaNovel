#!/usr/bin/env bash
set -euo pipefail
[[ ${COMPOSE_PROJECT_NAME:-} == janovelverify* ]]
test -s nginx/nginx.conf
mkdir -p state
cp state/slot.conf state/previous
restore() { mv state/previous state/slot.conf; docker compose exec -T proxy nginx -s reload; }
trap restore EXIT
echo 'set $slot maintenance;' > state/slot.conf
docker compose exec -T proxy nginx -s reload
sleep 1
for route in /api/auth/refresh /oauth2/authorization/google /api/applications /mcp /oauth2/token; do
    test "$(docker run --rm --network "container:$(docker compose ps -q proxy)" curlimages/curl:8.17.0 -sS --max-time 5 \
        -H 'Host: api.janovel.o-r.kr' "http://127.0.0.1:8080$route" -o /dev/null -w '%{http_code}')" = 503
done
echo '키 등록 전 쓰기·로그인 차단 통과'
