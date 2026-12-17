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


def say(message, log=None):
    # SSH가 끊겨도 배포는 이어가야 하므로 화면 출력 실패는 무시하고 로그에는 남긴다.
    if log:
        log.write(message + "\n")
        log.flush()
    try:
        print(message, flush=True)
    except OSError:
        pass


def run(args, log, **kwargs):
    # 자식이 SSH의 표준 입출력을 물려받으면 연결이 끊길 때 SIGPIPE로 죽는다.
    log.flush()
    return subprocess.run(args, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, **kwargs)


def inspect(target, log):
    result = subprocess.run(["docker", "image", "inspect", "-f", "{{.Id}} {{.Created}}", target],
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=log, text=True,
                            check=False)
    fields = result.stdout.split()
    if result.returncode or len(fields) != 2:
        return "", ""
    return fields[0], fields[1][:19]


def last_line():
    lines = LOG.read_text().strip().splitlines()
    return lines[-1] if lines else ""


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
    with open("state/auto-deploy.lock", "a") as lock, LOG.open("w") as log:
        LOG.chmod(0o600)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            say("다른 자동 배포가 진행 중입니다.", log)
            return 1
        if read("switching"):
            say("중단된 전환이 있어 자동 배포를 멈춥니다. 관리자가 deploy.sh recover를 실행하세요.", log)
            return 1
        run(["docker", "pull", "-q", image], log, check=True)
        image_id, created = inspect(image, log)
        active = read("active")
        active_id = read(active + ".id") if active else ""
        if active_id == image_id:
            say(f"이미 활성 슬롯 {active}에서 실행 중인 이미지입니다.", log)
            return 0
        if active_id:
            _, active_created = inspect(active_id, log)
            if not image_id or not active_created or created < active_created:
                say("활성 이미지보다 오래된 이미지는 배포하지 않습니다.", log)
                return 1

        wait = observation_wait(int(read("since", "0") or 0), time.time())
        if wait:
            say(f"이전 슬롯 관찰 시간이 끝날 때까지 {int(wait) + 5}초 기다립니다.", log)
            time.sleep(wait + 5)

        if needs_backup(backup_marker(), read("release"), time.time()):
            say("현재 릴리스의 백업을 실행합니다.", log)
            run(BACKUP, log, check=False)
            if needs_backup(backup_marker(), read("release"), time.time()):
                say("백업을 확인하지 못해 배포를 중단합니다.", log)
                return 1

        approved = Path("state/approved-image")
        tmp = approved.with_name("approved-image.tmp")
        tmp.write_text(image_id + "\n")
        tmp.chmod(0o600)
        tmp.replace(approved)

        say(f"{image} 배포를 시작합니다.", log)
        result = run(["./deploy.sh", image], log, check=False)
        # 공개 저장소의 Actions 로그에는 결과 요약만 보낸다. 전체 출력은 서버 로그에 남긴다.
        log.flush()
        summary = last_line()
        say(summary, None)
        say(f"deploy.sh 종료 코드 {result.returncode}. 전체 출력은 서버의 {LOG}에 있습니다.", log)
        return result.returncode


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else ""))
