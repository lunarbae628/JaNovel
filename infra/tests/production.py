"""실제 운영 비밀값을 읽지 않는 배포 계약 검사."""
import json
import subprocess
import tempfile
import shutil
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INFRA = ROOT / "infra"


class Deployment(unittest.TestCase):
    def test_isolated_storage_uses_same_pinned_image(self):
        import re
        files = (INFRA / "backup/test.sh", INFRA / "tests/smoke.sh",
                 ROOT / "backend/src/test/java/com/janovel/TestcontainersConfiguration.java")
        images = [re.findall(r"chainguard/minio@sha256:[a-f0-9]{64}", f.read_text()) for f in files]
        self.assertEqual(1, len(images[0]))
        self.assertEqual([images[0]] * 3, images)

    def test_runtime(self):
        dockerfile = ROOT / "backend/Dockerfile"
        self.assertTrue(dockerfile.is_file(), "운영 Dockerfile 누락")
        runtime = dockerfile.read_text()
        self.assertIn("USER pwuser", runtime)
        self.assertNotIn("COPY . ", runtime)
        prod = ROOT / "backend/src/main/resources/application-prod.yaml"
        self.assertIn("ddl-auto: validate", prod.read_text())

    def test_isolation(self):
        self.assertTrue((INFRA / "compose.yaml").is_file(), "운영 compose 누락")
        with tempfile.TemporaryDirectory() as temp:
            shutil.copy(INFRA / "compose.yaml", temp)
            shutil.copy(INFRA / "chromium-seccomp.json", temp)
            secrets = Path(temp) / "secrets"
            secrets.mkdir()
            for name in ("api", "migration", "db"):
                (secrets / (name + ".env")).touch()
            config = json.loads(subprocess.check_output(
                ["docker", "compose", "--env-file", "/dev/null", "--profile", "*",
                 "config", "--no-env-resolution", "--format", "json"], cwd=temp))
        services = config["services"]
        self.assertTrue(config["networks"]["db"]["internal"])
        for service in services.values():
            self.assertFalse(service.get("ports"))
        self.assertEqual({"db"}, set(services["postgres"]["networks"]))
        self.assertNotIn("db", services["proxy"]["networks"])
        for slot in ["blue", "green"]:
            app = services[slot]
            self.assertEqual({"db", "app"}, set(app["networks"]))
            self.assertTrue(app["read_only"])
            self.assertEqual("1", app["environment"].get("JANOVEL_POSTINGS_BROWSER_WORKERS"))
            self.assertEqual(["ALL"], app["cap_drop"])
            self.assertIn("no-new-privileges:true", app["security_opt"])
            self.assertEqual("prod", app["environment"]["SPRING_PROFILES_ACTIVE"])
            self.assertNotIn("POSTGRES_PASSWORD", str(app))
            self.assertNotIn("backup.env", str(app))
            self.assertIn("healthcheck", app)

    def test_requires_same_image_and_data(self):
        import sys
        sys.path.insert(0, str(INFRA))
        from deploy import validate_backup, check_image
        from unittest.mock import patch
        with patch("deploy.read", return_value="sha256:expected"):
            with self.assertRaises(SystemExit):
                check_image("sha256:unexpected")
            check_image("sha256:expected")
        source = dict(source_epoch=101, source_bucket="live", database="123:456", release="candidate",
                      endpoint_hash="hash")
        for field, bad in (("database","0:0"), ("release","other"), ("source_bucket","elsewhere"),
                           ("endpoint_hash","different"), ("source_epoch", 10000), ("source_epoch", -3600)):
            with self.subTest(field=field), self.assertRaises(SystemExit):
                validate_backup({**source, field:bad}, 110, "123:456", "live", "hash", "candidate")
        validate_backup(source, 110, "123:456", "live", "hash", "candidate")

    def test_reload_waits_for_new_proxy_pid(self):
        import sys
        sys.path.insert(0, str(INFRA))
        import deploy
        from unittest.mock import patch
        calls = []

        def compose(*args, capture=False):
            calls.append(args)
            if args[-2:] == ("-s", "/run/nginx.pid") and sum(c[-2:] == ("-s", "/run/nginx.pid") for c in calls) < 3:
                raise subprocess.CalledProcessError(1, args)
            return ""

        with patch("deploy.compose", side_effect=compose), patch("deploy.time.sleep"):
            deploy.reload_proxy()
        reloads = [i for i, c in enumerate(calls) if c[-2:] == ("-s", "reload")]
        checks = [i for i, c in enumerate(calls) if c[-2:] == ("-s", "/run/nginx.pid")]
        self.assertEqual(3, len(checks))
        self.assertEqual(1, len(reloads))
        self.assertLess(checks[-1], reloads[0])

    def test_reload_stops_when_proxy_never_starts(self):
        import sys
        sys.path.insert(0, str(INFRA))
        import deploy
        from unittest.mock import patch
        calls = []

        def compose(*args, capture=False):
            calls.append(args)
            if args[-2:] == ("-s", "/run/nginx.pid"):
                raise subprocess.CalledProcessError(1, args)
            return ""

        with patch("deploy.compose", side_effect=compose), patch("deploy.time.sleep"), \
                self.assertRaises(SystemExit):
            deploy.reload_proxy()
        self.assertFalse(any(c[-2:] == ("-s", "reload") for c in calls))

    def test_separate_backup_keys(self):
        import sys
        sys.path.insert(0, str(INFRA))
        from setup import backup_settings
        sample = dict(reader="readkey", reader_secret="read-secret", writer="writekey", writer_secret="write-secret",
                      target="https://" + "a"*32 + ".r2.cloudflarestorage.com", bucket="separate",
                      password="A"*40)
        data = backup_settings(**sample)
        self.assertIn("RESTIC_REPOSITORY=s3:" + sample["target"] + "/separate/janovel", data)
        self.assertNotIn("GOOGLE", data)
        for field, bad in (("writer", "readkey"), ("target", "http://localhost"), ("bucket","bad/name"),
                           ("password","short"), ("reader_secret", "x\nBAD=value")):
            with self.subTest(field=field), self.assertRaises(ValueError):
                backup_settings(**{**sample, field:bad})

    def test_secret_input(self):
        import sys
        sys.path.insert(0, str(INFRA))
        self.assertTrue((INFRA / 'setup.py').is_file(), "서버 비밀값 설치 도구 누락")
        from setup import build_secrets
        sample = dict(google_id="id.apps.googleusercontent.com",
                      google_secret="fake", access="access", secret="secret",
                      endpoint="https://"+"a"*32+".r2.cloudflarestorage.com", bucket="janovel-prod")
        files = build_secrets(**sample)
        self.assertNotIn("POSTGRES_PASSWORD", files["api.env"])
        self.assertNotIn("GOOGLE_CLIENT_SECRET", files["db.env"])
        self.assertNotIn("GOOGLE_CLIENT_SECRET", files["migration.env"])
        for field, invalid in [("google_secret", "a\nOPENAI_API_KEY=b"),
                               ("endpoint","https://other.example.com"), ("bucket","../a")]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                build_secrets(**{**sample, field: invalid})


if __name__ == '__main__':
    unittest.main()
