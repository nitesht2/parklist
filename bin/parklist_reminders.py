"""Mirror the parklist Inbox's reminders into an Apple Reminders list (macOS).

Inbox items "for user" get a reminder in the list, so they reach the person's
phone through iCloud. Ticking a reminder off marks its Inbox item done, and an
Inbox item finished in a chat completes its reminder. Reminders are reached
through `osascript -l JavaScript`; the sync logic takes any backend with the
same four methods, so tests run without a Mac.
"""
from __future__ import annotations

import datetime
import fcntl
import json
import os
import re
import subprocess
import tempfile
import time
from typing import Callable, Protocol

# Apple Reminders' own scale: 0 none, 1 high, 5 medium, 9 low (what its "!!!", "!!" and "!" show).
REMINDERS_PRIORITY = {"high": 1, "medium": 5, "low": 9}
ISO_DAY = re.compile(r"^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$")
DEFAULT_HOUR = 9


class Backend(Protocol):
    def ensure_list(self) -> None: ...
    def states(self) -> dict[str, bool]: ...
    def create(self, title: str, body: str, due: datetime.datetime | None, priority: int = 0) -> str: ...
    def complete(self, rid: str) -> None: ...


def parse_due(due: str | None) -> datetime.datetime | None:
    """A due date the Reminders app can take: YYYY-MM-DD, optionally with HH:MM (9:00 when no time)."""
    m = ISO_DAY.match((due or "").strip())
    if not m:
        return None
    y, mo, d, h, mi = m.groups()
    try:
        return datetime.datetime(int(y), int(mo), int(d), int(h) if h else DEFAULT_HOUR, int(mi) if mi else 0)
    except ValueError:
        return None


def body_of(item: dict) -> str:
    """The reminder's notes: the detail, words for when it is due, and where it was parked."""
    parts = []
    if item.get("detail"):
        parts.append(item["detail"])
    if item.get("due") and not parse_due(item["due"]):
        parts.append(f"Due: {item['due']}")
    src = (item.get("from") or {}).get("title")
    parts.append(f"parklist {item['id']}" + (f', parked in "{src}"' if src else ""))
    return "\n\n".join(parts)


# The JXA program: one action per call, its argument as JSON, its answer as JSON.
JXA = r"""
function run(argv) {
  const a = JSON.parse(argv[0])
  const app = Application('Reminders')
  let list = app.lists.whose({ name: a.list })
  if (list.length === 0) {
    if (a.op === 'states') return JSON.stringify({})
    app.lists.push(app.List({ name: a.list }))
  }
  list = app.lists.byName(a.list)
  if (a.op === 'ensure') return JSON.stringify(true)
  if (a.op === 'states') {
    const ids = list.reminders.id()
    const done = list.reminders.completed()
    const out = {}
    ids.forEach((id, k) => { out[id] = done[k] })
    return JSON.stringify(out)
  }
  if (a.op === 'create') {
    const props = { name: a.title, body: a.body }
    if (a.priority) props.priority = a.priority
    if (a.due) {
      const d = new Date(a.due[0], a.due[1] - 1, a.due[2], a.due[3], a.due[4])
      props.dueDate = d
      props.remindMeDate = d
    }
    const r = app.Reminder(props)
    list.reminders.push(r)
    return JSON.stringify(r.id())
  }
  if (a.op === 'complete') {
    list.reminders.byId(a.id).completed = true
    return JSON.stringify(true)
  }
  throw new Error('unknown op ' + a.op)
}
"""


class OsascriptReminders:
    """The real Reminders app, through osascript. macOS asks once for permission to control it."""

    def __init__(self, list_name: str, run: Callable[..., subprocess.CompletedProcess] = subprocess.run) -> None:
        self.list = list_name
        self.run = run

    def _call(self, op: str, **args) -> object:
        r = self.run(
            ["osascript", "-l", "JavaScript", "-e", JXA, json.dumps({"op": op, "list": self.list, **args})],
            capture_output=True, text=True, timeout=60,
        )
        if r.returncode != 0:
            msg = (r.stderr or r.stdout).strip()
            if "-1743" in msg or "not allowed" in msg.lower():
                msg = "macOS has not allowed this app to control Reminders (System Settings > Privacy & Security > Automation)"
            raise RuntimeError(f"Reminders: {msg}")
        return json.loads(r.stdout.strip() or "null")

    def ensure_list(self) -> None:
        self._call("ensure")

    def states(self) -> dict[str, bool]:
        return dict(self._call("states") or {})

    def create(self, title: str, body: str, due: datetime.datetime | None, priority: int = 0) -> str:
        parts = [due.year, due.month, due.day, due.hour, due.minute] if due else None
        return str(self._call("create", title=title, body=body, due=parts, priority=priority))

    def complete(self, rid: str) -> None:
        self._call("complete", id=rid)


def now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _load(path: str) -> dict:
    if not os.path.exists(path):
        return {"version": 1, "rev": 0, "updated": "", "writer": "", "nextId": 1, "items": []}
    for _ in range(5):
        try:
            with open(path) as f:
                return json.load(f)
        except json.JSONDecodeError:
            time.sleep(0.05)
    raise RuntimeError(f"{path}: not valid JSON")


def _save(path: str, ib: dict, stamp: str) -> None:
    ib["rev"] = int(ib.get("rev", 0)) + 1
    ib["updated"] = stamp
    ib["writer"] = f"reminders:{os.getpid()}"
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".inbox-")
    with os.fdopen(fd, "w") as f:
        json.dump(ib, f, indent=1)
        f.write("\n")
    os.replace(tmp, path)


def _note(item: dict, stamp: str, text: str) -> None:
    item.setdefault("log", []).append({"at": stamp, "by": "external", "text": text})
    item["log"] = item["log"][-20:]
    item["updated"] = stamp


def sync(inbox_path: str, backend: Backend, stamp: str | None = None) -> dict[str, list[str]]:
    """One round both ways. The slow Reminders calls run outside the Inbox lock;
    the Inbox is then re-read under the lock and changed by item id only."""
    stamp = stamp or now_iso()
    report: dict[str, list[str]] = {"created": [], "done_here": [], "completed_there": [], "gone": []}
    snapshot = _load(inbox_path).get("items", [])
    backend.ensure_list()
    states = backend.states()

    links: dict[str, str] = {}  # item id -> new reminder id
    finished: dict[str, str] = {}  # item id -> what happened, for items to mark
    for i in snapshot:
        rid = (i.get("reminder") or {}).get("id")
        is_open = i.get("status") == "todo"
        if rid and rid in states:
            if is_open and states[rid]:
                finished[i["id"]] = "ticked off in Reminders"
                report["done_here"].append(i["id"])
            elif not is_open and not states[rid]:
                backend.complete(rid)
                report["completed_there"].append(i["id"])
        elif rid and not (i.get("reminder") or {}).get("gone"):
            finished.setdefault(i["id"], "")  # the reminder was deleted: unlink it, keep the item
            report["gone"].append(i["id"])
        elif not rid and is_open and i.get("for", "user") == "user" and not (i.get("reminder") or {}).get("gone"):
            links[i["id"]] = backend.create(i["title"], body_of(i), parse_due(i.get("due")), REMINDERS_PRIORITY.get(i.get("priority") or "", 0))
            report["created"].append(i["id"])

    if not links and not finished:
        return report
    lock_path = inbox_path + ".lock"
    with open(lock_path, "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        ib = _load(inbox_path)
        for i in ib.get("items", []):
            if i["id"] in links:
                i["reminder"] = {"id": links[i["id"]]}
                _note(i, stamp, "added to Apple Reminders")
            if i["id"] in report["gone"]:
                i["reminder"] = {**(i.get("reminder") or {}), "gone": True}
                _note(i, stamp, "its reminder was deleted in Reminders; left open here")
            elif i["id"] in finished and i.get("status") == "todo":
                i["status"] = "done"
                _note(i, stamp, finished[i["id"]])
        _save(inbox_path, ib, stamp)
    return report


def guarded_sync(data_dir: str, list_name: str, min_seconds: float = 0, backend: Backend | None = None) -> dict | None:
    """sync() for callers that may overlap (every chat runs it): one at a time, and
    not again within min_seconds of the last round. None when it skipped."""
    shared = os.path.join(data_dir, "shared")
    os.makedirs(shared, exist_ok=True)
    state_path = os.path.join(shared, "reminders.json")
    with open(os.path.join(shared, "reminders.lock"), "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return None
        try:
            with open(state_path) as f:
                state = json.load(f)
        except (OSError, json.JSONDecodeError):
            state = {}
        if min_seconds and time.time() - float(state.get("last", 0)) < min_seconds:
            return None
        report: dict = {"list": list_name}
        try:
            report.update(sync(os.path.join(shared, "inbox.json"), backend or OsascriptReminders(list_name)))
            report["error"] = ""
        except Exception as err:  # reported to the caller and kept for the pane
            report["error"] = str(err)
        state = {"last": time.time(), "list": list_name, "error": report["error"]}
        with open(state_path, "w") as f:
            json.dump(state, f)
        return report
