"""서버에서 승인한 이미지 한 개만 전환한다. 공용 게이트웨이는 건드리지 않는다."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

STATE = Path("state")
SLOTS = {"blue": "green", "green": "blue"}


def read(name, default=""):
    path = STATE / name
    return path.read_text().strip() if path.exists() else default


def save(name, value):
    tmp = STATE / (name + ".tmp")
    tmp.write_text(str(value) + "\n")
    if name == "release":
        tmp.chmod(0o644)
    tmp.replace(STATE / name)


def compose(*args, capture=False):
    return subprocess.run(["docker", "compose", "--profile", "*", *args],
                          capture_output=capture, text=True, check=True).stdout


def probe(endpoint):
    return compose("exec", "-T", "proxy", "wget", "-T", "4", "-qO-",
                   "http://127.0.0.1:8081/" + endpoint, capture=True).strip()


def live(slot):
    for _ in range(12):
        try:
            if probe("slot") == slot and '"UP"' in probe("ready"):
                return
        except subprocess.CalledProcessError:
            pass
        time.sleep(1)
    raise RuntimeError("프록시와 준비 상태를 확인할 수 없습니다.")


def reload_proxy():
    # 방금 띄운 nginx는 PID 파일을 쓰기 전에 reload 신호를 받으면 실패한다.
    for _ in range(20):
        try:
            compose("exec", "-T", "proxy", "test", "-s", "/run/nginx.pid")
            break
        except subprocess.CalledProcessError:
            time.sleep(0.5)
    else:
        sys.exit("프록시가 시작되지 않았습니다.")
    compose("exec", "-T", "proxy", "nginx", "-t")
    compose("exec", "-T", "proxy", "nginx", "-s", "reload")


def route(slot, initial=False):
    save("slot.conf", f"set $slot {slot};")
    if initial:
        compose("up", "-d", "--no-deps", "proxy")
    reload_proxy()
    live(slot)


def commit(slot):
    save("release", read(slot + ".image"))
    save("active", slot)
    save("since", int(time.time()))
    save("checksum", hashlib.sha256((STATE / "slot.conf").read_bytes()).hexdigest())
    (STATE / "switching").unlink(missing_ok=True)


def validate_backup(data, now, database, bucket, endpoint_hash, release):
    if (not 0 <= now - data.get("source_epoch", 0) <= 3600 or data.get("database") != database
            or data.get("source_bucket") != bucket or data.get("endpoint_hash") != endpoint_hash
            or data.get("release") != release):
        sys.exit("현재 DB, 버킷, 릴리스에 맞는 한 시간 내 백업이 필요합니다.")


def require_backup(release):
    marker = Path("backup-status/backup.ok")
    if not marker.is_file():
        sys.exit("검증된 백업이 없습니다. 백업 후 같은 명령으로 다시 시도하세요.")
    config = dict(line.split("=", 1) for line in Path("secrets/api.env").read_text().splitlines()
                  if line.startswith("JANOVEL_STORAGE_"))
    database = compose("exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "janovel", "-Atc",
                       "SELECT system_identifier::text || ':' || oid::text FROM pg_control_system(), "
                       "pg_database WHERE datname=current_database()", capture=True).strip()
    endpoint_hash = hashlib.sha256(config["JANOVEL_STORAGE_ENDPOINT"].encode()).hexdigest()
    validate_backup(json.loads(marker.read_text()), time.time(), database,
                    config["JANOVEL_STORAGE_BUCKET"], endpoint_hash, release)


def check_image(image_id):
    if not image_id or read("approved-image") != image_id:
        sys.exit("관리자가 승인한 이미지와 다릅니다.")


def check_slot(slot):
    container = compose("ps", "-q", slot, capture=True).strip()
    actual = subprocess.check_output(["docker", "inspect", "-f", "{{.Image}}", container], text=True).strip()
    if actual != read(slot + ".id"):
        sys.exit("기록한 이미지와 실행 중인 이미지가 다릅니다.")


def maintenance():
    save("slot.conf", "set $slot maintenance;")
    compose("up", "-d", "--no-deps", "proxy")
    reload_proxy()
    for _ in range(10):
        if probe("slot") == "maintenance":
            return
        time.sleep(1)
    sys.exit("점검 상태를 확인할 수 없습니다.")


def check_resources():
    if shutil.disk_usage(".").free < 5 * 1024**3:
        sys.exit("배포 공간이 부족합니다.")
    if Path("/proc/meminfo").exists():
        available = re.search(r"MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text())
        if not available or int(available.group(1)) < 3 * 1024**2:
            sys.exit("이전 슬롯을 유지할 여유 메모리가 부족합니다.")


def deploy(image, recovery=None):
    active = read("active")
    if recovery and (active or not re.fullmatch("[0-9a-f]{64}", recovery)):
        sys.exit("빈 호스트에서만 검증된 복구 지점을 선택할 수 있습니다.")
    if active and active not in SLOTS:
        sys.exit("활성 슬롯 기록을 확인하세요.")
    if read("switching"):
        # 중단된 전환은 기록된 마지막 정상 슬롯으로만 돌린다. 컨테이너는 지우지 않는다.
        if image != "recover":
            sys.exit("중단된 전환이 있습니다. recover로 기존 슬롯을 먼저 복구하세요.")
        previous = read("switching")
        if previous == "initial":
            check_slot("blue")
            check_image(read("blue.id"))
            require_backup(read("blue.image"))
            route("blue")
            commit("blue")
            return
        if previous not in SLOTS:
            sys.exit("기존 슬롯을 확인하세요.")
        check_slot(previous)
        route(previous)
        commit(previous)
        return
    if active:
        if hashlib.sha256((STATE / "slot.conf").read_bytes()).hexdigest() != read("checksum"):
            sys.exit("슬롯 설정이 변경됐습니다.")
        if probe("slot") != active:
            sys.exit("실제 슬롯과 기록이 달라 정리를 중단했습니다.")
    target = SLOTS[active] if active else "blue"
    if image == "rollback":
        if not active or not read(target + ".image"):
            sys.exit("복귀할 슬롯이 없습니다.")
    else:
        if not re.fullmatch(r"(?:ghcr.io/lunarbae628/janovel@sha256:[a-f0-9]{64}|janovel:[a-f0-9]{7,64})", image):
            if not (os.environ.get("COMPOSE_PROJECT_NAME", "").startswith("janovelverify")
                    and image in ("janovel:trial", "janovel:missing")):
                sys.exit("검증할 이미지 참조가 올바르지 않습니다.")
        check_resources()
        if active:
            require_backup(read("release"))
            if read(target + ".image"):
                if time.time() - int(read("since")) < 600:
                    sys.exit("이전 슬롯 관찰 중입니다.")
                workers = compose("exec", "-T", "proxy", "ps", capture=True)
                if "shutting down" in workers:
                    sys.exit("기존 프록시 요청을 처리 중입니다.")
            live(active)
        image_id = subprocess.check_output(["docker", "image", "inspect", "-f", "{{.Id}}", image], text=True).strip()
        check_image(image_id)
        os.environ["RELEASE_IMAGE"] = os.environ[target.upper() + "_IMAGE"] = image_id
        compose("up", "-d", "--no-recreate", "--wait", "--wait-timeout", "90", "postgres")
        connections = compose("exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "janovel",
                              "-Atc", "SELECT current_setting('max_connections')::int-count(*) FROM pg_stat_activity",
                              capture=True)
        if int(connections) < 20:
            sys.exit("새 슬롯을 위한 DB 연결 부족")
        if recovery:
            receipt = compose("exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "janovel",
                              "-Atc", "SELECT snapshot,bucket,release FROM janovel_verified_restore", capture=True)
            bucket = next(line.split("=", 1)[1] for line in Path("secrets/api.env").read_text().splitlines()
                          if line.startswith("JANOVEL_STORAGE_BUCKET="))
            if receipt.strip() != f"{recovery}|{bucket}|{image}":
                sys.exit("복구 지점과 버킷, 이미지가 검증 기록과 다릅니다.")
        compose("run", "--rm", "--no-deps", "migrate")
        if not active and not recovery:
            existed = compose("exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "janovel",
                              "-Atc", "SELECT EXISTS (SELECT 1 FROM users)", capture=True)
            if existed.strip() != 'f':
                sys.exit("기존 사용자 데이터가 있어 최초 배포를 중단했습니다.")
        save(target + ".image", "")
        compose("up", "-d", "--no-deps", "--wait", "--wait-timeout", "120", target)
        compose("run", "--rm", "--no-deps", target, "--verify-storage")
        save(target + ".image", image)
        save(target + ".id", image_id)
    check_slot(target)
    for _ in range(3):
        compose("exec", "-T", target, "wget", "-q", "-T", "4", "-O", "/dev/null",
                "http://127.0.0.1:8080/actuator/health/readiness")
        time.sleep(1)
    if not active:
        maintenance()
        save("release", image)
        require_backup(image)
    save("switching", active or "initial")
    try:
        route(target, not active)
        commit(target)
    except BaseException:
        if active:
            route(active)
            commit(active)
        else:
            maintenance()
        raise
    print("활성 슬롯", target, read("release"))


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit("deploy.sh <image|rollback|recover>")
    STATE.mkdir(mode=0o700, exist_ok=True)
    STATE.chmod(0o711)  # 비밀값은 secrets에만 둔다. 백업은 release만 읽는다.
    with (STATE / "deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        deploy(*sys.argv[1:])
