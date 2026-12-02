"""Tests for the `npx parklist` installer (npm/bin/parklist.mjs), against a fake `claude` command."""
import os
import shutil
import stat
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "npm", "bin", "parklist.mjs")
NODE = shutil.which("node")

FAKE = """#!/bin/sh
echo "$@" >> "$CALLS"
case "$*" in
  --version) echo "9.9.9 (Claude Code)" ;;
  "plugin marketplace add"*) [ -n "$FAIL_ADD" ] && { echo "boom" >&2; exit 3; } ; echo added ;;
  "plugin install"*) echo installed ;;
esac
"""


@unittest.skipUnless(NODE, "node is not installed")
class Installer(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.calls = os.path.join(self.tmp.name, "calls.txt")
        fake = os.path.join(self.tmp.name, "claude")
        with open(fake, "w") as f:
            f.write(FAKE)
        os.chmod(fake, os.stat(fake).st_mode | stat.S_IEXEC)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def run_it(self, path: str, **env: str) -> subprocess.CompletedProcess:
        return subprocess.run([NODE, SCRIPT], capture_output=True, text=True,
                              env={"PATH": path, "CALLS": self.calls, **env})

    def test_adds_the_marketplace_then_installs_for_every_chat(self) -> None:
        r = self.run_it(f"{self.tmp.name}:/usr/bin:/bin")
        self.assertEqual(r.returncode, 0, r.stderr)
        with open(self.calls) as f:
            calls = f.read().splitlines()
        self.assertEqual(calls, ["--version", "plugin marketplace add nitesht2/parklist",
                                 "plugin install parklist@parklist --scope user"])
        self.assertIn("parklist is installed", r.stdout)
        self.assertIn("/parklist", r.stdout)

    def test_stops_with_a_clear_message_without_claude(self) -> None:
        r = self.run_it("/usr/bin:/bin")
        self.assertEqual(r.returncode, 1)
        self.assertIn("Claude Code is not installed", r.stderr)

    def test_stops_when_adding_the_marketplace_fails(self) -> None:
        r = self.run_it(f"{self.tmp.name}:/usr/bin:/bin", FAIL_ADD="1")
        self.assertEqual(r.returncode, 3)
        with open(self.calls) as f:
            self.assertNotIn("plugin install", f.read())


if __name__ == "__main__":
    unittest.main()
