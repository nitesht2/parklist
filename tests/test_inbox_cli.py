"""Tests for `bin/todo.py inbox`: run with `python3 -m unittest discover tests`."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor

CLI = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "bin", "todo.py")


class InboxCli(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.env = {**os.environ, "CLAUDE_TODO_DIR": self.tmp.name}

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def run_cli(self, *args: str, ok: bool = True) -> subprocess.CompletedProcess:
        r = subprocess.run([sys.executable, CLI, *args], env=self.env, capture_output=True, text=True)
        if ok:
            self.assertEqual(r.returncode, 0, r.stderr)
        return r

    def inbox(self) -> dict:
        with open(os.path.join(self.tmp.name, "shared", "inbox.json")) as f:
            return json.load(f)

    def test_add_list_done_drop_reopen(self) -> None:
        out = self.run_cli("inbox", "add", "Call the bank", "due=Friday", "--from", "cron").stdout
        self.assertIn('I1 user   todo    Call the bank — due Friday — from "cron"', out)
        self.run_cli("inbox", "add", "Re-run the backtest", "for=claude", "detail=after the close")
        items = self.inbox()["items"]
        self.assertEqual([i["id"] for i in items], ["I1", "I2"])
        self.assertEqual(items[1]["for"], "claude")
        self.assertEqual(items[1]["detail"], "after the close")
        self.assertEqual(items[0]["from"], {"session": "", "title": "cron"})

        self.run_cli("inbox", "done", "#i1")
        self.run_cli("inbox", "drop", "I2")
        self.assertEqual([i["status"] for i in self.inbox()["items"]], ["done", "dropped"])
        self.assertIn("(0 open)", self.run_cli("inbox").stdout)
        self.assertIn("Call the bank", self.run_cli("inbox", "list", "--all").stdout)
        self.run_cli("inbox", "reopen", "I1")
        self.assertIn("(1 open)", self.run_cli("inbox").stdout)

    def test_tags(self) -> None:
        self.run_cli("inbox", "add", "Post the carousel", "tag=#Work")
        self.run_cli("inbox", "add", "Send the cover letter", "tag=jobs")
        self.assertEqual([i.get("tag") for i in self.inbox()["items"]], ["work", "jobs"])
        out = self.run_cli("inbox", "list", "--tag", "jobs").stdout
        self.assertIn("Send the cover letter", out)
        self.assertNotIn("carousel", out)
        self.assertIn("tag:", self.run_cli("inbox", "add", "x", "tag=two words", ok=False).stderr)

    def test_priority_is_stored_and_listed_first(self) -> None:
        self.run_cli("inbox", "add", "Tidy notes", "priority=low")
        self.run_cli("inbox", "add", "Call the bank")
        self.run_cli("inbox", "add", "Pay rent", "priority=HIGH")
        self.run_cli("inbox", "add", "Renew domain", "priority=med")
        self.assertEqual([i.get("priority") for i in self.inbox()["items"]], ["low", None, "high", "medium"])
        lines = self.run_cli("inbox").stdout.splitlines()[1:]
        self.assertEqual([l.split()[0] for l in lines], ["I3", "I4", "I1", "I2"])
        self.assertIn("— high priority", lines[0])
        r = self.run_cli("inbox", "add", "Bad", "priority=urgent", ok=False)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("priority must be high, medium or low", r.stderr)

    def test_bad_input_is_refused(self) -> None:
        self.assertIn("no inbox item I9", self.run_cli("inbox", "done", "I9", ok=False).stderr)
        self.assertIn("for must be user", self.run_cli("inbox", "add", "x", "for=bob", ok=False).stderr)
        self.assertIn("unknown field", self.run_cli("inbox", "add", "x", "colour=red", ok=False).stderr)
        self.assertIn("needs a title", self.run_cli("inbox", "add", ok=False).stderr)

    def test_writers_at_once_lose_nothing(self) -> None:
        with ThreadPoolExecutor(max_workers=10) as pool:
            list(pool.map(lambda n: self.run_cli("inbox", "add", f"reminder {n}"), range(20)))
        items = self.inbox()["items"]
        self.assertEqual(len(items), 20)
        self.assertEqual(len({i["id"] for i in items}), 20)
        self.assertEqual(sorted(i["title"] for i in items), sorted(f"reminder {n}" for n in range(20)))


if __name__ == "__main__":
    unittest.main()
