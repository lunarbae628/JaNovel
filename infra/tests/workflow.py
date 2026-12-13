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


if __name__ == '__main__':
    unittest.main()
