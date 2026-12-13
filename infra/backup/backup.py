"""한 PostgreSQL 시점의 DB와 참조 객체를 암호화하고 외부에서 다시 읽어 검증한다."""
import argparse
from contextlib import closing
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import signal
import sys
import tempfile
import time
import urllib.request

import boto3
from botocore.config import Config
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
import psycopg2
from psycopg2 import sql

STATE = Path("/state")
MARKER = Path("/status/backup.ok")
CACHE = Path("/cache")
LOCK = 7261543952  # StoredFileCleanup.CLEANUP_LOCK
ENV = os.environ


def run(*args, cwd=None):
    return subprocess.check_output(args, cwd=cwd, stderr=subprocess.PIPE, timeout=1500)


def restic(*args, cwd=None):
    return run("restic", "--no-cache", *args, cwd=cwd)


def snapshots():
    return json.loads(restic("snapshots", "--json", "--tag", "verified", "--host", "janovel")) or []


def s3(prefix):
    return boto3.client("s3", endpoint_url=ENV[prefix + "_ENDPOINT"],
                        aws_access_key_id=ENV[prefix + "_ACCESS_KEY"],
                        aws_secret_access_key=ENV[prefix + "_SECRET_KEY"],
                        config=Config(signature_version="s3v4", connect_timeout=5, read_timeout=45,
                                      s3={"addressing_style": "path"}))


def inventory(cur):
    cur.execute("SELECT row_to_json(h) FROM flyway_schema_history h ORDER BY installed_rank")
    history = [row[0] for row in cur]
    if not history or not all(row["success"] for row in history):
        raise ValueError("Flyway 이력 오류")
    cur.execute("""
        SELECT id::text, user_id, purpose, object_key, content_type, size_bytes,
               status, delete_requested_at IS NOT NULL AS deleting
        FROM stored_files ORDER BY id
    """)
    files, pending = {}, {"uploading": [], "deleting": []}
    for row in cur.fetchall():
        item = dict(zip([col.name for col in cur.description], row))
        uid = item["id"]
        if item.pop("deleting"):
            pending["deleting"].append(uid)
        elif item.pop("status") == "uploading":
            pending["uploading"].append(uid)
        else:
            if item["object_key"] != f"users/{item['user_id']}/{item['purpose']}/{uid}":
                raise ValueError("파일 키와 소유자 불일치")
            files[uid] = item
    cur.execute("""
        SELECT source_image_file_id::text, user_id, 'posting_image'
          FROM applications WHERE source_image_file_id IS NOT NULL
        UNION ALL
        SELECT q.recording_file_id::text, a.user_id, 'interview_recording'
          FROM interview_questions q JOIN applications a ON q.application_id=a.id
         WHERE q.recording_file_id IS NOT NULL
    """)
    for uid, owner, purpose in cur:
        item = files.get(uid)
        if not item or (owner, purpose) != (item["user_id"], item["purpose"]):
            raise ValueError("공고 또는 질문의 파일 참조 오류")
    return {"files": files, "pending": pending, "flyway": history}


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def capture_objects(source, folder, files, previous):
    if not files:
        # 빈 버킷도 버킷 조회와 객체 읽기 권한을 확인한다. 403과 연결 실패는 전파한다.
        bucket = ENV["SOURCE_BUCKET"]
        source.head_bucket(Bucket=bucket)
        try:
            source.get_object(Bucket=bucket, Key="checks/" + os.urandom(24).hex())["Body"].close()
        except source.exceptions.NoSuchKey:
            pass
    key = hashlib.scrypt(ENV["RESTIC_PASSWORD"].encode(), salt=b"janovel-cache-v1",
                         n=16384, r=8, p=1, dklen=32)
    cipher = AESGCM(key)
    for path in CACHE.iterdir():
        if path.name not in files:
            path.unlink()
    for uid, item in files.items():
        cached = CACHE / uid
        request = dict(Bucket=ENV["SOURCE_BUCKET"], Key=item["object_key"])
        before = previous.get(uid)
        if before and cached.exists():
            head = source.head_object(**request)
            blob = cached.read_bytes()
            data = cipher.decrypt(blob[:12], blob[12:], uid.encode())
            if head["ContentLength"] != len(data):
                raise ValueError("원본 크기 불일치")
        else:
            head = source.get_object(**request)
            with closing(head["Body"]) as body:
                data = body.read()
        item.update(sha256=hashlib.sha256(data).hexdigest(), etag=head["ETag"])
        if len(data) != item["size_bytes"] or (before and before != item):
            raise ValueError("불변 파일의 크기 또는 내용 변경")
        if not before or not cached.exists():
            nonce = os.urandom(12)
            tmp = CACHE / (uid + ".tmp")
            tmp.write_bytes(nonce + cipher.encrypt(nonce, data, uid.encode()))
            tmp.replace(cached)
        (folder / uid).write_bytes(data)


def capture(source, folder, previous):
    with closing(psycopg2.connect(connect_timeout=10)) as db, db.cursor() as cur:
        db.autocommit = True
        cur.execute("SET lock_timeout='30s'")
        cur.execute("SET idle_in_transaction_session_timeout='25min'")
        cur.execute("SELECT pg_advisory_lock(%s)", (LOCK,))
        db.set_session(isolation_level="REPEATABLE READ", readonly=True, autocommit=False)
        cur.execute("""SELECT pg_export_snapshot(), floor(extract(epoch FROM transaction_timestamp()))::bigint,
                              current_setting('server_version')""")
        snapshot, epoch, version = cur.fetchone()
        info = inventory(cur)
        release = (STATE / "release").read_text().strip()
        if not release:
            raise ValueError("릴리스 미지정")
        cur.execute("""SELECT system_identifier::text || ':' || oid::text
                       FROM pg_control_system(), pg_database WHERE datname=current_database()""")
        info.update(source_epoch=epoch, postgres=version, release=release, source_bucket=ENV["SOURCE_BUCKET"],
                    database=cur.fetchone()[0], endpoint_hash=hashlib.sha256(ENV["SOURCE_ENDPOINT"].encode()).hexdigest())
        run("pg_dump", "-Fc", "--exclude-table=public.janovel_verified_restore", "--snapshot=" + snapshot, "-f", "db.dump", cwd=folder)
        capture_objects(source, folder, info["files"], previous)
        # 연결 단절로 잠금이 이미 풀렸다면 이번 복구 지점을 폐기한다.
        cur.execute("SELECT pg_advisory_unlock(%s)", (LOCK,))
        if not cur.fetchone()[0]:
            raise RuntimeError("파일 정리 잠금 상실")
        db.commit()
    info["dump_sha256"] = digest(folder / "db.dump")
    (folder / "manifest.json").write_text(json.dumps(info, sort_keys=True))
    return info


def verify(snapshot, folder):
    restic("restore", snapshot, "--target", str(folder), "--verify")
    info = json.loads((folder / "manifest.json").read_text())
    if digest(folder / "db.dump") != info["dump_sha256"]:
        raise ValueError("덤프 해시 불일치")
    run("pg_restore", "--list", "db.dump", cwd=folder)
    if {p.name for p in folder.iterdir()} != {"manifest.json", "db.dump", *info["files"]}:
        raise ValueError("백업 파일 목록 불일치")
    for uid, item in info["files"].items():
        if digest(folder / uid) != item["sha256"] or (folder / uid).stat().st_size != item["size_bytes"]:
            raise ValueError("객체 해시 또는 크기 불일치")
    return info


def once(source):
    if ENV["SOURCE_ACCESS_KEY"] == ENV["AWS_ACCESS_KEY_ID"]:
        raise ValueError("원본과 백업 키 분리 필요")
    with MARKER.with_suffix(".lock").open("a") as lock, tempfile.TemporaryDirectory() as name:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        latest = max(snapshots(), key=lambda x: x["time"], default=None)
        previous = json.loads(restic("dump", latest["id"], "/manifest.json"))["files"] if latest else {}
        folder = Path(name)
        info = capture(source, folder, previous)
        output = restic("backup", "--host", "janovel", "--tag", "candidate", "--force", "--json", ".", cwd=folder)
        snapshot = json.loads(output.splitlines()[-1])["snapshot_id"]
        with tempfile.TemporaryDirectory() as tmp:
            if verify(snapshot, Path(tmp)) != info:
                raise ValueError("백업 목록 불일치")
        restic("tag", "--set", "verified", snapshot)
        tmp = MARKER.with_suffix(".tmp")
        fields = ("source_epoch", "database", "source_bucket", "endpoint_hash", "release")
        tmp.write_text(json.dumps({k: info[k] for k in fields}) + "\n")
        tmp.chmod(0o644)
        tmp.replace(MARKER)


def check_sequences(cur):
    cur.execute("""
        SELECT table_name,column_name,pg_get_serial_sequence(format('public.%I',table_name),column_name)
          FROM information_schema.columns WHERE table_schema='public' AND is_identity='YES'
    """)
    for table, column, sequence in cur.fetchall():
        query = sql.SQL("SELECT max({}) FROM public.{}").format(sql.Identifier(column), sql.Identifier(table))
        cur.execute(query)
        maximum = cur.fetchone()[0]
        cur.execute(sql.SQL("SELECT last_value, is_called FROM {}").format(sql.Identifier(*sequence.split("."))))
        last, called = cur.fetchone()
        if maximum is not None and last + int(called) <= maximum:
            raise ValueError("시퀀스 충돌")


def restore(snapshot):
    if any(key.startswith("SOURCE_") for key in ENV) or ENV["PGUSER"] == "janovel_backup":
        raise ValueError("복구는 원본 자격 증명 없이 새 환경에서만 실행하세요")
    if snapshot not in {item["id"] for item in snapshots()}:
        raise ValueError("검증된 전체 복구 지점 ID 필요")
    bucket = ENV["TARGET_BUCKET"]
    with tempfile.TemporaryDirectory() as name, closing(s3("TARGET")) as target, \
            closing(psycopg2.connect(connect_timeout=10)) as db, db.cursor() as cur:
        cur.execute("SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace LIMIT 1")
        if cur.fetchone() or target.list_objects_v2(Bucket=bucket, MaxKeys=1)["KeyCount"]:
            raise ValueError("빈 DB와 새 버킷 필요")
        folder = Path(name)
        info = verify(snapshot, folder)
        if bucket == info["source_bucket"] or db.server_version // 10000 != int(info["postgres"].split(".")[0]):
            raise ValueError("복구 버킷 또는 DB 버전 확인 필요")
        run("pg_restore", "--single-transaction", "--no-owner", "--no-acl", "-d", ENV["PGDATABASE"],
            "db.dump", cwd=folder)
        cur.execute("DELETE FROM refresh_tokens")
        cur.execute("DELETE FROM oauth2_authorization")
        for table in ("janovel_mcp_pending", "janovel_oauth_pending", "spring_session",
                      "posting_import_jobs", "request_windows", "operation_leases"):
            cur.execute("SELECT to_regclass(%s)", ("public." + table,))
            if cur.fetchone()[0]:
                cur.execute(sql.SQL("DELETE FROM {}").format(sql.Identifier(table)))
        db.commit()
        current = inventory(cur)
        check_sequences(cur)
        for uid, item in info["files"].items():
            current["files"][uid].update(sha256=item["sha256"], etag=item["etag"])
        if any(info[k] != current[k] for k in current):
            raise ValueError("복구 DB와 목록 불일치")
        for uid, item in info["files"].items():
            request = dict(Bucket=bucket, Key=item["object_key"])
            target.put_object(**request, Body=(folder / uid).read_bytes(), ContentType=item["content_type"])
            with closing(target.get_object(**request)["Body"]) as body:
                if hashlib.sha256(body.read()).hexdigest() != item["sha256"]:
                    raise ValueError("복원한 파일 해시 불일치")
        # 복원 중단 시에는 이 표가 없어야 새 호스트가 서비스 개방을 거부한다.
        cur.execute("CREATE TABLE janovel_verified_restore (snapshot text, bucket text, release text)")
        cur.execute("INSERT INTO janovel_verified_restore VALUES (%s, %s, %s)", (snapshot, bucket, info["release"]))
        db.commit()
        print(json.dumps({"release": info["release"], "source_epoch": info["source_epoch"],
                          "files": len(info["files"]), "pending": info["pending"]}))


def status(epoch, now):
    if not epoch or epoch > now or now - epoch > 3600:
        return "overdue"
    return "warning" if now - epoch >= 2880 else "ok"


def notify(failed):
    epoch = json.loads(MARKER.read_text())["source_epoch"] if MARKER.exists() else None
    payload = json.dumps({"status": "failed" if failed else status(epoch, time.time()), "source_epoch": epoch})
    print(payload)
    url = ENV.get("BACKUP_MONITOR_URL")
    if url:
        if not url.startswith("https://"):
            raise ValueError("HTTPS 감시 URL 필요")
        req = urllib.request.Request(url, payload.encode(), {"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10):
            pass


def run_round(command, timeout):
    # 스케줄러가 임시 폴더를 소유한다. 덤프나 restic까지 종료한 뒤에만 삭제한다.
    with tempfile.TemporaryDirectory() as temp:
        with subprocess.Popen(command, start_new_session=True, env={**ENV, "TMPDIR": temp}) as process:
            try:
                return process.wait(timeout)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait()
                raise


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["init", "once", "schedule", "list", "retention", "restore"])
    parser.add_argument("snapshot", nargs="?")
    args = parser.parse_args()
    if args.command == "init":
        restic("init")
    elif args.command == "list":
        print(json.dumps(snapshots()))
    elif args.command == "retention":
        print(restic("forget", "--dry-run", "--tag", "verified", "--group-by", "host",
                     "--keep-within", "48h", "--keep-daily", "30").decode())
    elif args.command == "restore":
        restore(args.snapshot)
    elif args.command == "once":
        try:
            with closing(s3("SOURCE")) as source:
                once(source)
        except Exception:
            notify(True)
            raise
        notify(False)
    else:
        while True:
            start = time.monotonic()
            try:
                result = run_round([sys.executable, "-u", __file__, "once"], timeout=1800)
                delay = 300 if result else 1800
            except subprocess.TimeoutExpired:
                notify(True)
                delay = 300
            time.sleep(max(1, start + delay - time.monotonic()))


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except Exception as error:
        print("백업 작업 실패", type(error).__name__, file=sys.stderr)
        sys.exit(1)
