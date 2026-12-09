"""Tests for the Apple Reminders sync, against a fake Reminders app: `python3 -m unittest discover tests`."""
import datetime
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "bin"))
import parklist_reminders as pr  # noqa: E402


class FakeReminders:
    """Holds reminders in memory the way the Reminders app would."""

    def __init__(self) -> None:
        self.items: dict[str, dict] = {}
        self.calls: list[str] = []

    def ensure_list(self) -> None:
        self.calls.append("ensure")

    def states(self) -> dict[str, bool]:
        return {k: v["done"] for k, v in self.items.items()}

    def create(self, title, body, due, priority=0):
        rid = f"x-apple-reminder://R{len(self.items) + 1}"
        self.items[rid] = {"title": title, "body": body, "due": due, "priority": priority, "done": False}
        self.calls.append(f"create {title}")
        return rid

    def complete(self, rid: str) -> None:
        self.items[rid]["done"] = True
        self.calls.append(f"complete {rid}")


def item(n: int, title: str, **kw) -> dict:
    return {"id": f"I{n}", "title": title, "for": "user", "status": "todo",
            "from": {"session": "", "title": "chat"}, "created": "", "updated": "", **kw}


class Sync(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.shared = os.path.join(self.tmp.name, "shared")
        os.makedirs(self.shared)
        self.path = os.path.join(self.shared, "inbox.json")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def write(self, items: list[dict]) -> None:
        with open(self.path, "w") as f:
            json.dump({"version": 1, "rev": 1, "updated": "", "writer": "", "nextId": len(items) + 1, "items": items}, f)

    def items(self) -> dict[str, dict]:
        with open(self.path) as f:
            return {i["id"]: i for i in json.load(f)["items"]}

    def test_reminders_for_the_person_only_with_due_dates(self) -> None:
        self.write([
            item(1, "Call the bank", due="2026-12-04", detail="about the 1099"),
            item(2, "Renew the domain", due="Friday"),
            item(3, "Re-run the backtest", **{"for": "claude"}),
            item(4, "Old one", status="done"),
        ])
        fake = FakeReminders()
        report = pr.sync(self.path, fake, stamp="t1")
        self.assertEqual(report["created"], ["I1", "I2"])
        r1, r2 = fake.items["x-apple-reminder://R1"], fake.items["x-apple-reminder://R2"]
        self.assertEqual(r1["due"], datetime.datetime(2026, 12, 4, 9, 0))
        self.assertIn("about the 1099", r1["body"])
        self.assertIsNone(r2["due"])
        self.assertIn("Due: Friday", r2["body"])
        got = self.items()
        self.assertEqual(got["I1"]["reminder"], {"id": "x-apple-reminder://R1"})
        self.assertNotIn("reminder", got["I3"])
        self.assertEqual(got["I1"]["log"][-1]["text"], "added to Apple Reminders")

        # A second round changes nothing and creates nothing twice.
        again = pr.sync(self.path, fake, stamp="t2")
        self.assertEqual(again, {"created": [], "done_here": [], "completed_there": [], "gone": []})
        self.assertEqual(len(fake.items), 2)

    def test_done_flows_both_ways(self) -> None:
        self.write([item(1, "Pay rent"), item(2, "Book flights")])
        fake = FakeReminders()
        pr.sync(self.path, fake)
        fake.items["x-apple-reminder://R1"]["done"] = True  # ticked off on the phone
        got = self.items()
        got["I2"]["status"] = "done"  # finished in a chat's sidebar
        self.write(list(got.values()))

        report = pr.sync(self.path, fake, stamp="t3")
        self.assertEqual(report["done_here"], ["I1"])
        self.assertEqual(report["completed_there"], ["I2"])
        self.assertTrue(fake.items["x-apple-reminder://R2"]["done"])
        after = self.items()
        self.assertEqual(after["I1"]["status"], "done")
        self.assertEqual(after["I1"]["log"][-1]["text"], "ticked off in Reminders")
        self.assertTrue(after["I1"]["updated"] == "t3")

    def test_a_deleted_reminder_leaves_the_item_open_and_is_not_made_again(self) -> None:
        self.write([item(1, "Water the plants")])
        fake = FakeReminders()
        pr.sync(self.path, fake)
        fake.items.clear()
        self.assertEqual(pr.sync(self.path, fake)["gone"], ["I1"])
        got = self.items()["I1"]
        self.assertEqual((got["status"], got["reminder"]["gone"]), ("todo", True))
        self.assertEqual(pr.sync(self.path, fake)["created"], [])

    def test_priority_reaches_reminders_on_its_own_scale(self) -> None:
        self.write([item(1, "Pay rent", priority="high"), item(2, "Renew domain", priority="medium"),
                    item(3, "Tidy notes", priority="low"), item(4, "Call mom")])
        fake = FakeReminders()
        pr.sync(self.path, fake)
        got = {v["title"]: v["priority"] for v in fake.items.values()}
        self.assertEqual(got, {"Pay rent": 1, "Renew domain": 5, "Tidy notes": 9, "Call mom": 0})

    def test_osascript_gets_the_priority(self) -> None:
        sent: list[dict] = []

        def run(cmd, **_):
            sent.append(json.loads(cmd[-1]))
            return subprocess.CompletedProcess(cmd, 0, stdout='"x-apple-reminder://R1"', stderr="")

        pr.OsascriptReminders("parklist", run=run).create("Pay rent", "", None, 1)
        self.assertEqual((sent[0]["op"], sent[0]["priority"]), ("create", 1))

    def test_a_chat_write_during_the_slow_calls_is_kept(self) -> None:
        self.write([item(1, "Call mom")])

        class Slow(FakeReminders):
            def create(inner, title, body, due, priority=0):
                # A chat adds I2 while Reminders is busy.
                with open(self.path) as f:
                    ib = json.load(f)
                ib["items"].append(item(2, "Added meanwhile"))
                with open(self.path, "w") as f:
                    json.dump(ib, f)
                return super().create(title, body, due, priority)

        pr.sync(self.path, Slow())
        got = self.items()
        self.assertEqual(sorted(got), ["I1", "I2"])
        self.assertIn("reminder", got["I1"])

    def test_parse_due(self) -> None:
        self.assertEqual(pr.parse_due("2026-12-05 14:30"), datetime.datetime(2026, 12, 5, 14, 30))
        self.assertIsNone(pr.parse_due("2026-02-30"))
        self.assertIsNone(pr.parse_due("next week"))

    def test_guarded_sync_runs_one_at_a_time_and_not_too_often(self) -> None:
        self.write([item(1, "One")])
        fake = FakeReminders()
        first = pr.guarded_sync(self.tmp.name, "parklist", backend=fake)
        self.assertEqual(first["created"], ["I1"])
        self.assertIsNone(pr.guarded_sync(self.tmp.name, "parklist", min_seconds=60, backend=fake))

        class Broken(FakeReminders):
            def ensure_list(inner):
                raise RuntimeError("Reminders: not allowed")

        failed = pr.guarded_sync(self.tmp.name, "parklist", backend=Broken())
        self.assertEqual(failed["error"], "Reminders: not allowed")
        with open(os.path.join(self.shared, "reminders.json")) as f:
            self.assertEqual(json.load(f)["error"], "Reminders: not allowed")

    def test_osascript_errors_say_how_to_allow_access(self) -> None:
        def denied(*_a, **_k):
            return subprocess.CompletedProcess([], 1, "", "execution error: Not authorized to send Apple events to Reminders. (-1743)")

        with self.assertRaises(RuntimeError) as err:
            pr.OsascriptReminders("parklist", run=denied).states()
        self.assertIn("Privacy & Security > Automation", str(err.exception))


if __name__ == "__main__":
    unittest.main()
