#!/usr/bin/env bash
# 격리한 PostgreSQL과 백엔드 컨테이너를 띄우고 k6 부하 시험을 돌린 뒤 모두 지운다.
# 백엔드는 운영 Dockerfile로 만든 이미지를 운영과 같은 메모리 2GB·힙 50%·DB 연결 12개·보안 설정으로 띄우고,
# CPU는 홈서버(i7-8550U)에 가깝게 줄인다.
# 사용법: (cd backend && ./gradlew bootJar) 후 저장소 루트에서 bash loadtest/run.sh [janovel|posting]
#   janovel(기본): 글 쓰기와 AI 채팅. STEPS=50,100,200,400 HOLD_SEC=180 RAMP_SEC=60 AI_EVERY_SEC=180(0이면 AI 없음)
#   posting: 공고 가져오기. RATES=10,20,30,40,60(분당 요청) HOLD_SEC=180 RAMP_SEC=30 MIX=60,25,15(text,spa,image)
#   공통: API_CPUS=2 PG_CPUS=1 BROWSER_WORKERS=1 MODEL_SLOTS=(설정하지 않으면 서버 기본값), 가짜 모델 지연은 fake-openai.mjs 참고
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
script=${1:-janovel}
[ -f "$root/loadtest/$script.js" ] || { echo "시나리오는 janovel 또는 posting입니다." >&2; exit 1; }
ls "$root"/backend/build/libs/janovel-*.jar >/dev/null 2>&1 \
  || { echo "먼저 (cd backend && ./gradlew bootJar)를 실행하세요." >&2; exit 1; }

if [ "$script" = janovel ]; then
  STEPS=${STEPS:-50,100,200,400}
  USERS=${USERS:-$(echo "$STEPS" | tr ',' '\n' | sort -n | tail -1)}
else
  USERS=${USERS:-200}
fi
API_CPUS=${API_CPUS:-2}
PG_CPUS=${PG_CPUS:-1}
CHAT_SLOTS=16
API_PORT=${API_PORT:-18081}
FAKE_PORT=${FAKE_PORT:-18080}
SUBNET=${SUBNET:-11.200.0}  # 공고 주소 검사가 사설 IP를 막으므로 공개 대역처럼 보이는 내부 네트워크를 쓴다.
out="$root/_workspace/loadtest/$(date +%Y%m%d-%H%M%S)-$script"
mkdir -p "$out"

id=lt$RANDOM
net=$id-net pg=$id-pg api=$id-api site=$id-site
fake_pid= sampler_pid=
cleanup() {
  [ -n "$sampler_pid" ] && kill "$sampler_pid" 2>/dev/null || true
  [ -n "$fake_pid" ] && kill "$fake_pid" 2>/dev/null || true
  docker logs "$api" > "$out/api.log" 2>&1 || true
  docker rm -fv "$api" "$pg" "$site" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  echo "결과: $out"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

echo "백엔드 이미지 빌드 중..."
docker build -q -t janovel:loadtest "$root/backend" >/dev/null

docker network create --subnet "$SUBNET.0/24" "$net" >/dev/null
password=$(openssl rand -hex 16)
docker run -d --name "$pg" --network "$net" --cpus "$PG_CPUS" --memory 1g --log-driver=none \
  -e POSTGRES_PASSWORD="$password" postgres:17-bookworm >/dev/null
docker run -d --name "$site" --network "$net" --ip "$SUBNET.10" --log-driver=none \
  -v "$root/loadtest/fake-posting-site.mjs:/site.mjs:ro" node:22-alpine node /site.mjs >/dev/null

FAKE_PORT=$FAKE_PORT node "$root/loadtest/fake-openai.mjs" > "$out/fake-openai.log" 2>&1 &
fake_pid=$!
node "$root/loadtest/gen-image.mjs" "$out/posting.png"

wait_fake() {
  for _ in $(seq 1 10); do
    kill -0 "$fake_pid" 2>/dev/null || return 1
    if curl -fs --max-time 1 "http://127.0.0.1:$FAKE_PORT/stats" |
      node -e 'const stats = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
               process.exit(stats.pid === Number(process.argv[1]) ? 0 : 1)' "$fake_pid" 2>/dev/null; then
      return 0
    fi
    sleep 1
  done
  return 1
}

wait_postgres() {
  for _ in $(seq 1 60); do
    docker inspect -f '{{.State.Running}}' "$pg" | grep -qx true || return 1
    docker exec "$pg" pg_isready -q -t 1 -h 127.0.0.1 -U postgres && return 0
    sleep 1
  done
  return 1
}

wait_fake || { echo "가짜 모델 시작 실패" >&2; cat "$out/fake-openai.log" >&2; exit 1; }
wait_postgres || { echo "PostgreSQL 준비 실패" >&2; exit 1; }

model="http://host.docker.internal:$FAKE_PORT/v1/responses"
docker run -d --name "$api" --network "$net" --cpus "$API_CPUS" --memory 2g --pids-limit 384 \
  --read-only --init --cap-drop ALL --security-opt no-new-privileges:true \
  --security-opt "seccomp=$root/infra/chromium-seccomp.json" \
  --tmpfs /tmp:rw,exec,nosuid,nodev,size=768m,mode=1777 --shm-size 256m \
  --add-host host.docker.internal:host-gateway --add-host "jobs.loadtest.example:$SUBNET.10" \
  -p "127.0.0.1:$API_PORT:8080" \
  -e SPRING_PROFILES_ACTIVE=local -e SERVER_ADDRESS=0.0.0.0 -e SPRING_DOCKER_COMPOSE_ENABLED=false \
  -e SPRING_DATASOURCE_URL="jdbc:postgresql://$pg:5432/postgres" \
  -e SPRING_DATASOURCE_USERNAME=postgres -e SPRING_DATASOURCE_PASSWORD="$password" \
  -e SPRING_DATASOURCE_HIKARI_MAXIMUMPOOLSIZE=12 -e SPRING_DATASOURCE_HIKARI_CONNECTIONTIMEOUT=5000 \
  -e JANOVEL_STORAGE_ENDPOINT=http://127.0.0.1:9 -e JANOVEL_STORAGE_PUBLICENDPOINT=http://127.0.0.1:9 \
  -e JANOVEL_STORAGE_ACCESS_KEY=loadtest -e JANOVEL_STORAGE_SECRET_KEY=loadtest \
  -e JANOVEL_AI_CONCURRENCY_SLOTS="$CHAT_SLOTS" \
  -e OPENAI_API_KEY=loadtest -e JANOVEL_WRITING_MODELENDPOINT="$model" -e JANOVEL_POSTINGS_MODELENDPOINT="$model" \
  -e JANOVEL_POSTINGS_BROWSER_WORKERS="${BROWSER_WORKERS:-1}" ${MODEL_SLOTS:+-e JANOVEL_POSTINGS_MODELSLOTS=$MODEL_SLOTS} \
  -e JANOVEL_AUTH_ACCESSTOKENTTL=PT3H -e GOOGLE_CLIENT_ID=unused -e GOOGLE_CLIENT_SECRET=unused \
  janovel:loadtest >/dev/null

echo "백엔드 시작 대기 중..."
for _ in $(seq 1 120); do
  curl -sf "http://127.0.0.1:$API_PORT/actuator/health/readiness" >/dev/null && break
  docker inspect -f '{{.State.Running}}' "$api" | grep -q true || { docker logs "$api" | tail -40; exit 1; }
  sleep 1
done
curl -sf "http://127.0.0.1:$API_PORT/actuator/health/readiness" >/dev/null || { docker logs "$api" | tail -40; exit 1; }

docker exec -i "$pg" psql -q -U postgres -v users="$USERS" < "$root/loadtest/seed.sql"

# 5초마다 컨테이너 자원, DB 연결 상태, 사용 중인 자리, 가짜 모델 동시 처리 수를 기록한다.
(
  echo "time,api_cpu,api_mem,api_pids,pg_cpu,db_active,db_idle,leases,ai_slots,model_chat,model_posting"
  while sleep 5; do
    stats=$(docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}} {{.PIDs}}' "$api" "$pg" 2>/dev/null)
    api_stats=$(echo "$stats" | awk -v n="$api" '$1==n{print $2","$3","$6}')
    pg_cpu=$(echo "$stats" | awk -v n="$pg" '$1==n{print $2}')
    db=$(docker exec -i "$pg" psql -XqAt -U postgres -v ON_ERROR_STOP=1 -v chat_slots="$CHAT_SLOTS" \
      < "$root/loadtest/resources.sql" | tr '\n|' ',,')
    fake=$(curl -fs --max-time 2 "http://127.0.0.1:$FAKE_PORT/stats" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(`${j.chat.active},${j.postingText.active+j.postingImage.active}`)})' 2>/dev/null)
    echo "$(date +%H:%M:%S),$api_stats,$pg_cpu,${db%,},$fake"
  done
) > "$out/resources.csv" &
sampler_pid=$!

envs=(-e BASE_URL="http://127.0.0.1:$API_PORT" -e USERS="$USERS" -e SUMMARY_FILE="$out/summary.json" -e IMAGE_FILE="$out/posting.png")
for name in STEPS RATES MIX RAMP_SEC HOLD_SEC AI_EVERY_SEC; do
  [ -n "${!name:-}" ] && envs+=(-e "$name=${!name}")
done
result=0
k6 run --quiet "${envs[@]}" "$root/loadtest/$script.js" 2>&1 | tee "$out/k6.txt" || result=$?
curl -fs --max-time 2 "http://127.0.0.1:$FAKE_PORT/stats" > "$out/fake-openai-stats.json" || true
exit "$result"
