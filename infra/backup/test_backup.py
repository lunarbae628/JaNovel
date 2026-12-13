"""test.sh가 격리한 일회용 PostgreSQL과 MinIO에서만 실행한다."""
import json
import os
from pathlib import Path
import subprocess
import time
import unittest
from unittest.mock import patch

import boto3
import psycopg2

import backup


def owner():
    return psycopg2.connect(user="janovel_migration", password="owner")


def cli(*args):
    return subprocess.run(["python3", "/app/backup.py", *args], check=True, stdout=subprocess.PIPE).stdout


class BackupTests(unittest.TestCase):
    def test_empty_database_still_requires_source_read_access(self):
        from unittest.mock import Mock
        source = Mock()
        source.head_bucket.side_effect = PermissionError("source")
        with self.assertRaises(PermissionError):
            backup.capture_objects(source, Path("/tmp"), {}, {})

    def test_timeout_removes_partial_dump(self):
        before = set(Path("/tmp").iterdir())
        with self.assertRaises(subprocess.TimeoutExpired):
            backup.run_round(["python3", "-c",
                "import tempfile,time;tempfile.mkdtemp();time.sleep(5)"], timeout=0.5)
        self.assertEqual(set(Path("/tmp").iterdir()), before)

    def test_freshness_uses_source_time(self):
        self.assertEqual(backup.status(100, 2979), "ok")
        self.assertEqual(backup.status(100, 2980), "warning")
        self.assertEqual(backup.status(100, 3701), "overdue")
        self.assertEqual(backup.status(None, 100), "overdue")

    def test_replacement_failures_and_disaster_recovery(self):
        for attempt in range(30):
            try:
                db = owner()
                break
            except psycopg2.OperationalError:
                time.sleep(1)
        else:
            self.fail("테스트 DB를 준비하지 못했습니다.")
        db.autocommit = True
        sql = db.cursor()
        sql.execute(Path("/schema.sql").read_text())
        transient = ["janovel_mcp_pending", "janovel_oauth_pending", "spring_session",
                     "posting_import_jobs", "request_windows", "operation_leases"]
        for table in transient:
            sql.execute("SELECT to_regclass(%s)", (table,))
            if not sql.fetchone()[0]:
                sql.execute(f"CREATE TABLE {table} (id int); INSERT INTO {table} VALUES (1)")
        sql.execute("""
            CREATE TABLE flyway_schema_history(installed_rank integer, version text, success boolean);
            INSERT INTO flyway_schema_history VALUES (1,'1',true);
            INSERT INTO users(email,name) VALUES ('user@example.org','user');
            INSERT INTO application_statuses(user_id,name,color,"group",position)
                VALUES (1,'test','gray','done',0);
            INSERT INTO applications(user_id,company,role,status_id) VALUES (1,'test','test',1);
            INSERT INTO interview_preparations(application_id) VALUES (1);
            INSERT INTO refresh_tokens(user_id,token_hash,expires_at) VALUES (1,'test',now());
            INSERT INTO oauth2_authorization(id,registered_client_id,principal_name,authorization_grant_type)
                VALUES ('test','test','test','test');
        """)
        source = boto3.client("s3", endpoint_url="http://source:9000", aws_access_key_id="source",
                              aws_secret_access_key="synthetic")
        source.create_bucket(Bucket="live")
        source.create_bucket(Bucket="restored")
        self.addCleanup(source.close)
        backup.capture_objects(source, Path("/tmp"), {}, {})
        repo = boto3.client("s3", endpoint_url="http://repo:9000")
        self.addCleanup(repo.close)
        repo.create_bucket(Bucket="snapshots")
        old, new, pending = [f"00000000-0000-4000-8000-{i:012d}" for i in range(3)]
        prefix = "users/1/interview_recording/"
        for uid in [old, pending]:
            sql.execute("""INSERT INTO stored_files(id,user_id,purpose,status,object_key,content_type,size_bytes)
                        VALUES (%s,1,'interview_recording',%s,%s,'audio/webm',3)""",
                        (uid, "ready" if uid == old else "uploading", prefix + uid))
        sql.execute("""INSERT INTO interview_questions(application_id,client_id,position,prompt,answer,recording_file_id)
                    VALUES (1,'q',1,'q','a',%s)""", (old,))
        source.put_object(Bucket="live", Key=prefix + old, Body=b"abc")
        cli("init")
        self.assertTrue(repo.list_objects_v2(Bucket="snapshots", Prefix="config")["KeyCount"])

        def replace(**kwargs):
            sql.execute("SELECT pg_try_advisory_lock(7261543952)")
            self.assertFalse(sql.fetchone()[0])
            sql.execute("""INSERT INTO stored_files(id,user_id,purpose,status,object_key,content_type,size_bytes)
                        VALUES (%s,1,'interview_recording','ready',%s,'audio/webm',3)""", (new, prefix + new))
            sql.execute("UPDATE interview_questions SET recording_file_id=%s", (new,))
            sql.execute("UPDATE stored_files SET delete_requested_at=now() WHERE id=%s", (old,))

        source.meta.events.register("before-call.s3.GetObject", replace)
        backup.once(source)
        source.meta.events.unregister("before-call.s3.GetObject", replace)
        marker = Path("/status/backup.ok")
        receipt = json.loads(marker.read_text())
        self.assertEqual(receipt["release"], "janovel:trial")
        self.assertEqual(receipt["source_bucket"], "live")
        self.assertRegex(receipt["database"], r"^[0-9]+:[0-9]+$")
        epoch = receipt["source_epoch"]
        self.assertLessEqual(epoch, time.time())
        [first] = json.loads(cli("list"))
        with self.assertRaises(subprocess.CalledProcessError):
            cli("once")  # 교체한 객체가 없음
        self.assertEqual(json.loads(marker.read_text())["source_epoch"], epoch)
        self.assertEqual(json.loads(cli("list")), [first])
        source.put_object(Bucket="live", Key=prefix + new, Body=b"def")
        cli("once")
        self.assertTrue(marker.stat().st_mode & 0o004)
        self.assertFalse((Path("/cache") / old).exists())
        self.assertNotEqual(b"def", (Path("/cache") / new).read_bytes())

        def no_reread(**kwargs):
            self.fail("변경이 없는 객체를 다시 내려받았습니다.")
        source.meta.events.register("before-call.s3.GetObject", no_reread)
        backup.once(source)
        source.meta.events.unregister("before-call.s3.GetObject", no_reread)
        cli("retention")
        saved = marker.read_text()
        sql.execute("UPDATE applications SET source_image_file_id=%s", (new,))
        with self.assertRaises(ValueError):
            backup.inventory(sql)
        sql.execute("UPDATE applications SET source_image_file_id=NULL")
        admin = psycopg2.connect(user="postgres", password="synthetic")
        admin.autocommit = True

        def disconnect(**kwargs):
            q = admin.cursor()
            q.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='janovel_backup'")
            self.assertEqual(q.fetchall(), [(True,)])

        source.meta.events.register("before-call.s3.HeadObject", disconnect)
        with self.assertRaises(psycopg2.OperationalError):
            backup.once(source)
        source.meta.events.unregister("before-call.s3.HeadObject", disconnect)
        self.assertEqual(marker.read_text(), saved)
        with patch.object(backup, "verify", side_effect=ValueError("mismatch")):
            with self.assertRaises(ValueError):
                backup.once(source)
        self.assertEqual(len(json.loads(cli("list"))), 3)
        self.assertEqual(marker.read_text(), saved)
        with open("/tmp/full", "wb", buffering=0) as out:
            with self.assertRaises(OSError):
                while True:
                    out.write(bytes(1024 * 1024))
            with self.assertRaises((OSError, subprocess.CalledProcessError)):
                backup.once(source)
        Path("/tmp/full").unlink()
        self.assertEqual(marker.read_text(), saved)

        admin.cursor().execute("CREATE DATABASE drill OWNER janovel_migration")
        with patch.dict(os.environ, PGUSER="janovel_migration", PGPASSWORD="owner", PGDATABASE="drill",
                        TARGET_ENDPOINT="http://source:9000", TARGET_BUCKET="restored",
                        TARGET_ACCESS_KEY="source", TARGET_SECRET_KEY="synthetic"):
            for key in list(os.environ):
                if key.startswith("SOURCE_"):
                    del os.environ[key]
            result = json.loads(cli("restore", first["id"]))
            self.assertEqual(result["source_epoch"], epoch)
            self.assertEqual(result["pending"], {"uploading": [pending], "deleting": []})
            with self.assertRaises(subprocess.CalledProcessError):
                cli("restore", first["id"])
            with owner() as other:
                q = other.cursor()
                q.execute("SELECT snapshot, bucket FROM janovel_verified_restore")
                self.assertEqual(q.fetchone(), (first["id"], "restored"))
                q.execute("SELECT recording_file_id::text FROM interview_questions")
                self.assertEqual(q.fetchone(), (old,))
                for table in ["refresh_tokens", "oauth2_authorization", *transient]:
                    q.execute("SELECT count(*) FROM " + table)
                    self.assertEqual(q.fetchone(), (0,))
        self.assertEqual(source.get_object(Bucket="restored", Key=prefix + old)["Body"].read(), b"abc")
        self.assertEqual(source.list_objects_v2(Bucket="restored")["KeyCount"], 1)


if __name__ == "__main__":
    unittest.main()
