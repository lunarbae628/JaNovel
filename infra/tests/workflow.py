import unittest
import re
from pathlib import Path


class Workflow(unittest.TestCase):
    def test_main_only(self):
        path = Path(__file__).resolve().parents[2]/".github/workflows/release.yml"
        self.assertTrue(path.is_file())
        config = path.read_text()
        self.assertIn("refs/heads/main", config)
        for action in re.findall(r"uses: (.*)", config):
            self.assertRegex(action, r"@[a-f0-9]{40}$")
        self.assertIn("packages: write", config)
        self.assertIn("needs: verify", config)
        self.assertIn("trivy", config)
        self.assertIn("rootfs --no-progress --scanners vuln", config)
        self.assertNotIn("SSH_PRIVATE_KEY", config)
        self.assertNotIn("JANOVEL_STORAGE_SECRET_KEY", config)

    def deploy_block(self):
        config = (Path(__file__).resolve().parents[2]/".github/workflows/release.yml").read_text()
        self.assertIn("\n  deploy:\n", config)
        return config.split("\n  deploy:\n", 1)[1]

    def test_deploy_only_on_main(self):
        block = self.deploy_block()
        self.assertIn("needs: publish", block)
        self.assertIn("environment: production", block)
        self.assertIn("github.ref == 'refs/heads/main'", block)
        self.assertIn("github.event_name != 'pull_request'", block)

    def test_deploy_sends_only_image(self):
        block = self.deploy_block()
        self.assertNotIn("actions/checkout", block)
        for option in ("BatchMode=yes", "IdentitiesOnly=yes", "StrictHostKeyChecking=yes"):
            self.assertIn(option, block)
        self.assertRegex(block, r'"\$HOME_SERVER_USER@\$HOME_SERVER_HOST" "\$IMAGE"( \|\| status=\$\?)?\n')
        for name in ("HOME_SERVER_HOST", "HOME_SERVER_PORT", "HOME_SERVER_USER",
                     "HOME_SERVER_SSH_KEY", "HOME_SERVER_KNOWN_HOSTS"):
            self.assertIn(f"secrets.{name}", block)
        self.assertIn("needs.publish.outputs.image", block)
        self.assertRegex(block, r"ssh -n ")

    def test_deploy_retries_only_connection_failures(self):
        block = self.deploy_block()
        self.assertIn("for attempt in 1 2 3 4 5 6", block)
        self.assertIn('[ "$status" -ne 255 ] && exit "$status"', block)
        self.assertIn("sleep 10", block)

    def test_deploy_skips_when_main_moved(self):
        block = self.deploy_block()
        self.assertIn("git ls-remote", block)
        self.assertIn("$GITHUB_SHA", block)


if __name__ == '__main__':
    unittest.main()
