"""운영 서버 없이 자동 배포 진입 스크립트의 판단을 검사한다."""
import os
import signal
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

INFRA = Path(__file__).resolve().parents[2] / "infra"
sys.path.insert(0, str(INFRA))

import auto_deploy  # noqa: E402

IMAGE = "ghcr.io/lunarbae628/janovel@sha256:" + "a" * 64


class Server:
    """임시 디렉터리에 상태 파일을 두고 docker·deploy 호출을 기록한다."""

    def __init__(self, root, active_id="sha256:old", pulled_id="sha256:new", backup_fixes=True):
        self.root = Path(root)
        (self.root / "state").mkdir()
        (self.root / "backup-status").mkdir()
        self.pulled_id = pulled_id
        self.backup_fixes = backup_fixes
        self.calls = []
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
        if args[:2] == ["docker", "pull"]:
            return subprocess.CompletedProcess(args, 0, "", "")
        if args[:3] == ["docker", "image", "inspect"]:
            return subprocess.CompletedProcess(args, 0, self.pulled_id + "\n", "")
        if "backup" in args and "once" in args:
            if self.backup_fixes:
                self.marker(release="janovel:old")
            return subprocess.CompletedProcess(args, 0, "", "")
        if args[0] == "./deploy.sh":
            self.hangup = signal.getsignal(signal.SIGHUP)
            self.deploy_stdout = kwargs.get("stdout")
            return subprocess.CompletedProcess(args, 0, "", "")
        raise AssertionError(f"예상하지 못한 명령 {args}")


class AutoDeploy(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
