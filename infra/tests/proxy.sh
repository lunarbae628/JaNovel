#!/usr/bin/env bash
# 배포 프로필과 테스트 DB로 실행 중인 격리 슬롯 앞에서 점검한다.
set -euo pipefail
[[ ${COMPOSE_PROJECT_NAME:-} == janovelverify* ]]
test -s nginx/nginx.conf || { echo "전용 프록시 설정 누락"; exit 1; }
dc() { docker compose --profile '*' "$@"; }
mkdir -p state
test -s state/slot.conf
dc up -d --no-deps proxy
dc exec -T proxy nginx -t
dc exec -T proxy wget -qO- http://127.0.0.1:8081/ready | grep -q UP
call() {
    docker run --rm --network "container:$(dc ps -q proxy)" curlimages/curl:8.17.0 -sS --max-time 8 \
        -H 'Host: api.janovel.o-r.kr' "$@" -o /dev/null
}
for route in /actuator/health /swagger-ui.html /api/auth/dev-login /v3/api-docs /mcp/other \
             /.well-known/other /oauth2/other /api/mcp/other /other; do
    test "$(call -w '%{http_code}' "http://127.0.0.1:8080$route")" = 404
done
for origin in https://janovel.o-r.kr https://other.o-r.kr; do
    code=$(call -w '%{http_code}' -X OPTIONS -H "Origin: $origin" -H 'Access-Control-Request-Method: POST' http://127.0.0.1:8080/api/auth/refresh)
    if [[ $origin == https://janovel.o-r.kr ]]; then test "$code" = 200; else test "$code" = 403; fi
done
call -w '%{redirect_url}' -H 'Forwarded: proto=http;host=evil.invalid' -H 'X-Forwarded-Host: evil.invalid' \
  http://127.0.0.1:8080/oauth2/authorization/google | python3 -c 'import sys, urllib.parse as u; print(u.parse_qs(u.urlparse(sys.stdin.read()).query)["redirect_uri"][0])' | grep -Fxq 'https://api.janovel.o-r.kr/login/oauth2/code/google'
echo "게이트웨이 경로, 출처, OAuth 주소 통과"
