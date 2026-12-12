"""`todo.py inbox swap`: the plugin's locked "save only if nobody else did"."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor

TODO = os.path.join(os.path.dirname(__file__), "..", "bin", "todo.py")


class SwapTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = os.path.join(self.tmp.name, "shared", "inbox.json")

    def swap(self, was, now) -> int:
        return subprocess.run(
            [sys.executable, TODO, "inbox", "swap"],
            input=json.dumps({"was": was, "now": now}), text=True, capture_output=True,
            env={**os.environ, "CLAUDE_TODO_DIR": self.tmp.name},
        ).returncode

    def read(self):
        if not os.path.exists(self.path):
            return None
        with open(self.path, encoding="utf-8", newline="") as f:
            return f.read()

    def test_saves_when_the_file_is_as_read(self) -> None:
        self.assertEqual(self.swap(None, "one\n"), 0)
        self.assertEqual(self.swap("one\n", "two é\n"), 0)
        self.assertEqual(self.read(), "two é\n")

    def test_refuses_when_someone_saved_in_between(self) -> None:
        self.swap(None, "theirs\n")
        self.assertEqual(self.swap(None, "mine\n"), 3)
        self.assertEqual(self.swap("old\n", "mine\n"), 3)
        self.assertEqual(self.read(), "theirs\n")

    def test_many_chats_saving_at_once_lose_nothing(self) -> None:
        def add(n: int) -> None:
            while True:
                was = self.read()
                items = json.loads(was) if was else []
                code = self.swap(was, json.dumps(items + [n]))
                if code == 0:
                    return
                self.assertEqual(code, 3)

        with ThreadPoolExecutor(max_workers=12) as pool:
            list(pool.map(add, range(24)))
        self.assertEqual(sorted(json.loads(self.read())), list(range(24)))


if __name__ == "__main__":
    unittest.main()
