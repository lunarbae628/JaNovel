"""운영 서버 없이 자동 배포 진입 스크립트의 판단을 검사한다."""
import io
import os
import signal
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

INFRA = Path(__file__).resolve().parents[2] / "infra"
sys.path.insert(0, str(INFRA))

import auto_deploy  # noqa: E402

IMAGE = "ghcr.io/lunarbae628/janovel@sha256:" + "a" * 64


class Server:
    """임시 디렉터리에 상태 파일을 두고 docker·deploy 호출을 기록한다."""

    def __init__(self, root, active_id="sha256:old", pulled_id="sha256:new", backup_fixes=True,
                 created="2026-12-18T00:00:00.5Z", active_created="2026-12-17T00:00:00Z"):
        self.root = Path(root)
        (self.root / "state").mkdir()
        (self.root / "backup-status").mkdir()
        self.pulled_id = pulled_id
        self.backup_fixes = backup_fixes
        self.created = {pulled_id: created, active_id: active_created}
        self.calls = []
        self.options = []
        for name, value in {"active": "blue", "blue.id": active_id, "since": "0",
                            "release": "janovel:old"}.items():
            (self.root / "state" / name).write_text(value + "\n")
        self.marker(release="janovel:other")

    def marker(self, release, epoch=None):
        import json, time
        (self.root / "backup-status/backup.ok").write_text(json.dumps(
            {"release": release, "source_epoch": epoch if epoch is not None else int(time.time())}))

    def run(self, args, **kwargs):
        import subprocess
        self.calls.append(list(args))
        self.options.append(kwargs)
        if args[:2] == ["docker", "pull"]:
            return subprocess.CompletedProcess(args, 0, "", "")
        if args[:3] == ["docker", "image", "inspect"]:
            target = self.pulled_id if args[-1] == IMAGE else args[-1]
            return subprocess.CompletedProcess(args, 0, f"{target} {self.created[target]}\n", "")
        if "backup" in args and "once" in args:
            if self.backup_fixes:
                self.marker(release="janovel:old")
            return subprocess.CompletedProcess(args, 0, "", "")
        if args[0] == "./deploy.sh":
            self.hangup = signal.getsignal(signal.SIGHUP)
            self.deploy_stdout = kwargs.get("stdout")
            kwargs["stdout"].write("내부 설정 SECRET-LIKE\n" * 50 + "활성 슬롯 blue 완료\n")
            return subprocess.CompletedProcess(args, 0, "", "")
        raise AssertionError(f"예상하지 못한 명령 {args}")


class Base(unittest.TestCase):
    def setUp(self):
        self.cwd = os.getcwd()
        self.tmp = tempfile.TemporaryDirectory()
        os.chdir(self.tmp.name)
        self.hangup = signal.getsignal(signal.SIGHUP)

    def tearDown(self):
        signal.signal(signal.SIGHUP, self.hangup)
        os.chdir(self.cwd)
        self.tmp.cleanup()

    def start(self, server):
        with patch("auto_deploy.subprocess.run", side_effect=server.run), \
                patch("auto_deploy.time.sleep"):
            return auto_deploy.main(IMAGE)


class AutoDeploy(Base):
    def test_accepts_only_this_repository_digest(self):
        self.assertEqual(IMAGE, auto_deploy.parse_image(f"  {IMAGE}\n"))

    def test_rejects_other_images(self):
        for raw in ("", "janovel:trial", IMAGE.replace("lunarbae628", "someone"),
                    IMAGE + "; rm -rf /", IMAGE[:-1], "ghcr.io/lunarbae628/janovel:latest"):
            with self.subTest(raw=raw), self.assertRaises(SystemExit):
                auto_deploy.parse_image(raw)

    def test_waits_only_for_remaining_observation(self):
        self.assertEqual(300, auto_deploy.observation_wait(1000, 1300))
        self.assertEqual(0, auto_deploy.observation_wait(1000, 1700))

    def test_backup_must_match_release_and_be_recent(self):
        self.assertTrue(auto_deploy.needs_backup(None, "r", 5000))
        self.assertTrue(auto_deploy.needs_backup({"release": "other", "source_epoch": 4900}, "r", 5000))
        self.assertTrue(auto_deploy.needs_backup({"release": "r", "source_epoch": 1999}, "r", 5000))
        self.assertFalse(auto_deploy.needs_backup({"release": "r", "source_epoch": 4900}, "r", 5000))

    def test_same_image_is_noop(self):
        server = Server(self.tmp.name, active_id="sha256:new")
        self.assertEqual(0, self.start(server))
        self.assertFalse(any(call[0] == "./deploy.sh" for call in server.calls))

    def test_fails_when_backup_still_stale(self):
        server = Server(self.tmp.name, backup_fixes=False)
        self.assertEqual(1, self.start(server))
        self.assertFalse(any(call[0] == "./deploy.sh" for call in server.calls))
        self.assertFalse((Path("state") / "approved-image").exists())

    def test_backs_up_then_approves_and_deploys(self):
        server = Server(self.tmp.name)
        self.assertEqual(0, self.start(server))
        names = [" ".join(call[:3]) for call in server.calls]
        self.assertLess(next(i for i, n in enumerate(names) if "backup" in " ".join(server.calls[i])),
                        names.index(f"./deploy.sh {IMAGE}"))
        self.assertEqual("sha256:new", (Path("state") / "approved-image").read_text().strip())
        self.assertEqual(0o600, (Path("state") / "approved-image").stat().st_mode & 0o777)

    def test_ignores_hangup_and_logs_to_file(self):
        server = Server(self.tmp.name)
        self.start(server)
        self.assertEqual(signal.SIG_IGN, server.hangup)
        self.assertTrue(hasattr(server.deploy_stdout, "write"))
        self.assertTrue((Path("state") / "auto-deploy.log").exists())


class AutoDeployGuards(Base):
    def test_children_never_share_ssh_streams(self):
        server = Server(self.tmp.name)
        self.start(server)
        for args, options in zip(server.calls, server.options):
            with self.subTest(args=args[:3]):
                # 표준 출력·오류를 SSH에서 물려받지 않고 입력도 닫는다.
                self.assertIsNotNone(options.get("stdout"))
                self.assertIsNotNone(options.get("stderr"))
                self.assertEqual(subprocess.DEVNULL, options.get("stdin"))

    def test_rejects_image_older_than_active(self):
        server = Server(self.tmp.name, created="2026-12-16T00:00:00Z")
        self.assertEqual(1, self.start(server))
        self.assertFalse(any(call[0] == "./deploy.sh" for call in server.calls))
        self.assertFalse((Path("state") / "approved-image").exists())

    def test_stops_when_switch_was_interrupted(self):
        server = Server(self.tmp.name)
        (Path("state") / "switching").write_text("blue\n")
        self.assertEqual(1, self.start(server))
        self.assertFalse(any(call[0] == "./deploy.sh" for call in server.calls))
        self.assertFalse((Path("state") / "approved-image").exists())

    def test_prints_only_summary_but_keeps_full_log(self):
        server = Server(self.tmp.name)
        out = io.StringIO()
        with redirect_stdout(out):
            self.start(server)
        self.assertIn("활성 슬롯 blue 완료", out.getvalue())
        self.assertNotIn("SECRET-LIKE", out.getvalue())
        self.assertIn("SECRET-LIKE", (Path("state") / "auto-deploy.log").read_text())


class DeployUser(unittest.TestCase):
    def test_deploy_user_can_only_run_entry_as_owner(self):
        script = (INFRA / "deploy-user.sh").read_text()
        self.assertIn("NOPASSWD: %s", script)
        self.assertIn('entry=/srv/janovel/auto-deploy.sh', script)
        self.assertIn(",restrict %s", script)
        self.assertIn("install -d -m 755 -o root -g root", script)
        self.assertNotRegex(script, r"usermod[^\n]*-[a-zA-Z]*G")


if __name__ == "__main__":
    unittest.main()
