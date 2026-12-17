"""GitHub Actions가 보낸 이미지 참조 하나로 검증·대기·백업 뒤 deploy.sh를 실행한다.

배포 전용 SSH 키의 강제 명령으로만 실행된다. 셸이나 다른 인자는 받지 않는다.
"""
import fcntl
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time

from deploy import read

IMAGE = re.compile(r"ghcr\.io/lunarbae628/janovel@sha256:[a-f0-9]{64}")
OBSERVATION = 600  # deploy.py가 이전 슬롯을 지키는 시간과 같다.
BACKUP_MAX_AGE = 3000  # deploy.py의 한 시간 기준보다 여유를 둔다.
BACKUP = ["docker", "compose", "-f", "compose.yaml", "-f", "backup/compose.yaml",
          "run", "--rm", "--no-deps", "backup", "once"]
LOG = Path("state/auto-deploy.log")


def say(message):
    # SSH가 끊겨도 배포는 이어가야 하므로 출력 실패는 무시한다.
    try:
        print(message, flush=True)
    except OSError:
        pass


def parse_image(raw):
    image = raw.strip()
    if not IMAGE.fullmatch(image):
        sys.exit("배포할 이미지 참조가 올바르지 않습니다.")
    return image


def observation_wait(since, now):
    return max(0, since + OBSERVATION - now)


def needs_backup(marker, release, now):
    return (marker is None or marker.get("release") != release
            or now - marker.get("source_epoch", 0) > BACKUP_MAX_AGE)


def backup_marker():
    path = Path("backup-status/backup.ok")
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def main(raw):
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    image = parse_image(raw)
    with open("state/auto-deploy.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        subprocess.run(["docker", "pull", "-q", image], check=True)
        image_id = subprocess.run(["docker", "image", "inspect", "-f", "{{.Id}}", image],
                                  check=True, capture_output=True, text=True).stdout.strip()
        active = read("active")
        if active and read(active + ".id") == image_id:
            say(f"이미 활성 슬롯 {active}에서 실행 중인 이미지입니다.")
            return 0

        wait = observation_wait(int(read("since", "0") or 0), time.time())
        if wait:
            say(f"이전 슬롯 관찰 시간이 끝날 때까지 {int(wait) + 5}초 기다립니다.")
            time.sleep(wait + 5)

        if needs_backup(backup_marker(), read("release"), time.time()):
            say("현재 릴리스의 백업을 실행합니다.")
            subprocess.run(BACKUP, check=False)
            if needs_backup(backup_marker(), read("release"), time.time()):
                say("백업을 확인하지 못해 배포를 중단합니다.")
                return 1

        approved = Path("state/approved-image")
        tmp = approved.with_name("approved-image.tmp")
        tmp.write_text(image_id + "\n")
        tmp.chmod(0o600)
        tmp.replace(approved)

        say(f"{image} 배포를 시작합니다.")
        with LOG.open("w") as log:
            LOG.chmod(0o600)
            result = subprocess.run(["./deploy.sh", image], stdout=log, stderr=subprocess.STDOUT, check=False)
        try:
            say(LOG.read_text()[-6000:])
        except OSError:
            pass
        say(f"deploy.sh 종료 코드 {result.returncode}")
        return result.returncode


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else ""))
