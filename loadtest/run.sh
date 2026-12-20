#!/usr/bin/env bash
# 격리한 PostgreSQL과 백엔드 컨테이너를 띄우고 k6 부하 시험을 돌린 뒤 모두 지운다.
# 백엔드는 운영과 같은 메모리 2GB·힙 50%·DB 연결 12개로 제한하고, CPU는 홈서버(i7-8550U)에 가깝게 줄인다.
# 사용법: (cd backend && ./gradlew bootJar) 후 저장소 루트에서 bash loadtest/run.sh
# 주요 환경 변수: STEPS=50,100,200,400 HOLD_SEC=180 RAMP_SEC=60 AI_EVERY_SEC=180(0이면 AI 없음)
#                 API_CPUS=2 PG_CPUS=1 FAKE_MIN_MS=5000 FAKE_MAX_MS=15000
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
jar=$(ls "$root"/backend/build/libs/janovel-*.jar 2>/dev/null | grep -v plain | head -1 || true)
[ -n "$jar" ] || { echo "먼저 (cd backend && ./gradlew bootJar)를 실행하세요." >&2; exit 1; }

STEPS=${STEPS:-50,100,200,400}
USERS=${USERS:-$(echo "$STEPS" | tr ',' '\n' | sort -n | tail -1)}
API_CPUS=${API_CPUS:-2}
PG_CPUS=${PG_CPUS:-1}
API_PORT=${API_PORT:-18081}
FAKE_PORT=${FAKE_PORT:-18080}
out="$root/_workspace/loadtest/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$out"

id=lt$RANDOM
net=$id-net pg=$id-pg api=$id-api
fake_pid= sampler_pid=
cleanup() {
  [ -n "$sampler_pid" ] && kill "$sampler_pid" 2>/dev/null || true
  [ -n "$fake_pid" ] && kill "$fake_pid" 2>/dev/null || true
  docker logs "$api" > "$out/api.log" 2>&1 || true
  docker rm -fv "$api" "$pg" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  echo "결과: $out"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

docker network create "$net" >/dev/null
password=$(openssl rand -hex 16)
docker run -d --name "$pg" --network "$net" --cpus "$PG_CPUS" --memory 1g --log-driver=none \
  -e POSTGRES_PASSWORD="$password" postgres:17-bookworm >/dev/null

FAKE_PORT=$FAKE_PORT node "$root/loadtest/fake-openai.mjs" > "$out/fake-openai.log" 2>&1 &
fake_pid=$!

until docker exec "$pg" pg_isready -q -U postgres 2>/dev/null; do sleep 1; done

docker run -d --name "$api" --network "$net" --cpus "$API_CPUS" --memory 2g --pids-limit 384 \
  --add-host host.docker.internal:host-gateway -p "127.0.0.1:$API_PORT:8080" \
  -v "$jar:/app/janovel.jar:ro" \
  -e SPRING_PROFILES_ACTIVE=local -e SERVER_ADDRESS=0.0.0.0 -e SPRING_DOCKER_COMPOSE_ENABLED=false \
  -e SPRING_DATASOURCE_URL="jdbc:postgresql://$pg:5432/postgres" \
  -e SPRING_DATASOURCE_USERNAME=postgres -e SPRING_DATASOURCE_PASSWORD="$password" \
  -e SPRING_DATASOURCE_HIKARI_MAXIMUMPOOLSIZE=12 -e SPRING_DATASOURCE_HIKARI_CONNECTIONTIMEOUT=5000 \
  -e JANOVEL_STORAGE_ENDPOINT=http://127.0.0.1:9 -e JANOVEL_STORAGE_PUBLICENDPOINT=http://127.0.0.1:9 \
  -e JANOVEL_STORAGE_ACCESS_KEY=loadtest -e JANOVEL_STORAGE_SECRET_KEY=loadtest \
  -e OPENAI_API_KEY=loadtest -e JANOVEL_WRITING_MODELENDPOINT="http://host.docker.internal:$FAKE_PORT/v1/responses" \
  -e JANOVEL_AUTH_ACCESSTOKENTTL=PT3H -e GOOGLE_CLIENT_ID=unused -e GOOGLE_CLIENT_SECRET=unused \
  eclipse-temurin:21-jre java -XX:MaxRAMPercentage=50 -jar /app/janovel.jar >/dev/null

echo "백엔드 시작 대기 중..."
for _ in $(seq 1 120); do
  curl -sf "http://127.0.0.1:$API_PORT/actuator/health/readiness" >/dev/null && break
  docker inspect -f '{{.State.Running}}' "$api" | grep -q true || { docker logs "$api" | tail -40; exit 1; }
  sleep 1
done
curl -sf "http://127.0.0.1:$API_PORT/actuator/health/readiness" >/dev/null || { docker logs "$api" | tail -40; exit 1; }

docker exec -i "$pg" psql -q -U postgres -v users="$USERS" < "$root/loadtest/seed.sql"

# 5초마다 컨테이너 자원, DB 연결 상태, 사용 중인 AI 자리를 기록한다.
(
  echo "time,api_cpu,api_mem,pg_cpu,db_active,db_idle,ai_slots,fake_active"
  while sleep 5; do
    stats=$(docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}' "$api" "$pg" 2>/dev/null)
    api_cpu=$(echo "$stats" | awk -v n="$api" '$1==n{print $2}')
    api_mem=$(echo "$stats" | awk -v n="$api" '$1==n{print $3}')
    pg_cpu=$(echo "$stats" | awk -v n="$pg" '$1==n{print $2}')
    db=$(docker exec "$pg" psql -tA -U postgres -c "SELECT count(*) FILTER (WHERE state <> 'idle'), count(*) FILTER (WHERE state = 'idle') FROM pg_stat_activity WHERE backend_type = 'client backend' AND application_name <> 'psql'; SELECT count(*) FROM operation_leases WHERE expires_at > now();" 2>/dev/null | tr '\n|' ',,' )
    fake=$(curl -s "http://127.0.0.1:$FAKE_PORT/stats" | sed -E 's/.*"active":([0-9]+).*/\1/')
    echo "$(date +%H:%M:%S),$api_cpu,$api_mem,$pg_cpu,${db%,},$fake"
  done
) > "$out/resources.csv" &
sampler_pid=$!

k6 run --quiet -e BASE_URL="http://127.0.0.1:$API_PORT" -e STEPS="$STEPS" -e USERS="$USERS" \
  -e RAMP_SEC="${RAMP_SEC:-60}" -e HOLD_SEC="${HOLD_SEC:-180}" -e AI_EVERY_SEC="${AI_EVERY_SEC:-180}" \
  -e SUMMARY_FILE="$out/summary.json" "$root/loadtest/janovel.js" | tee "$out/k6.txt" || true
