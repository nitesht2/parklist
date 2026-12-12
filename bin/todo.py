#!/usr/bin/env python3
"""Read or change a chat's to-do file from a shell or a background script.

The todo plugin keeps one JSON file per chat in $CLAUDE_TODO_DIR (default
~/.claude/todo), named <session-id>.json. The pane re-reads it within a few
seconds of a change, and Claude hears of every status change made here.

  todo.py [-s SESSION] list [--all]     one line per item
  todo.py [-s SESSION] get T3
  todo.py [-s SESSION] set T9 status=done note="CI passed" [--wake]
  todo.py [-s SESSION] add waiting "CI on PR 74028" who=Jenkins [--wake]
  todo.py [-s SESSION] add external "VPN down" who="IT helpdesk"
  todo.py [-s SESSION] add user "Which fix?" options=A,B body="A: revert. B: patch."
  todo.py guidance                      the guidance every chat follows
  todo.py guidance add "Name the person on anything that waits on a human."
  todo.py guidance rm G2
  todo.py inbox                         the Inbox every chat shares
  todo.py inbox add "Call the bank" due=Friday [for=claude] [detail=...] [tag=home]
  todo.py inbox done I3                 (or drop I3, reopen I3)
  todo.py reminders sync --list parklist  mirror the Inbox to Apple Reminders (macOS)
  todo.py later approve I7              approve a scheduled Claude run (in a dialog you click)
  todo.py later list | cancel I7        scheduled runs
  todo.py later due                     start approved runs whose time has come (chats call it each minute)

-s defaults to the most recently changed file. --wake starts a Claude turn
when the pane sees the change (if the chat has auto-submit on).
"""
import argparse
import datetime
import fcntl
import json
import os
import re
import sys
import tempfile

FIELDS = {"status", "title", "detail", "progress", "who", "body", "why"}
STATUSES = {"todo", "doing", "waiting", "blocked", "done", "dropped"}
MAX_OPTIONS = 4
MAX_OPTION_LEN = 16


BUILTIN = ["claude", "user", "waiting", "external"]
KIND = {"claude": "task", "user": "action", "waiting": "wait", "external": "blocker"}
STATUS = {"waiting": "waiting", "external": "blocked"}


def data_dir():
    return os.path.expanduser(os.environ.get("CLAUDE_TODO_DIR") or "~/.claude/todo")


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def files():
    d = data_dir()
    if not os.path.isdir(d):
        return []
    out = [os.path.join(d, f) for f in os.listdir(d) if f.endswith(".json")]
    return sorted(out, key=os.path.getmtime, reverse=True)


def pick(session):
    if session:
        path = os.path.join(data_dir(), session if session.endswith(".json") else session + ".json")
        if not os.path.exists(path):
            sys.exit(f"no to-do file {path}")
        return path
    found = files()
    if not found:
        sys.exit(f"no to-do files in {data_dir()}")
    return found[0]


def load(path):
    for _ in range(5):
        try:
            with open(path) as f:
                return json.load(f)
        except json.JSONDecodeError:
            pass
    sys.exit(f"{path}: not valid JSON")


def save(path, db):
    db["rev"] = int(db.get("rev", 0)) + 1
    db["updated"] = now()
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".todo-")
    with os.fdopen(fd, "w") as f:
        json.dump(db, f, indent=1)
        f.write("\n")
    os.replace(tmp, path)


def guidance_path():
    return os.path.join(data_dir(), "shared", "guidance.json")


def load_guidance():
    path = guidance_path()
    if not os.path.exists(path):
        return {"version": 1, "rev": 0, "updated": "", "nextId": 1, "rules": [], "sections": []}
    return load(path)


def guidance(args):
    g = load_guidance()
    if args.action == "show":
        for r in g.get("rules", []):
            print(f"{r['id']:>4} {r['text']}")
        for s in g.get("sections", []):
            print(f"  section {s['id']}: {s['title']}")
        if not g.get("rules") and not g.get("sections"):
            print("no guidance yet")
        return
    path = guidance_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        g = load_guidance()
        if args.action == "add":
            n = int(g.get("nextId", 1))
            g.setdefault("rules", []).append({"id": f"G{n}", "text": args.text, "added": now(), "from": "todo.py"})
            g["nextId"] = n + 1
        else:
            want = args.text.lstrip("#").upper()
            if not any(r["id"] == want for r in g.get("rules", [])):
                sys.exit(f"no rule {want}")
            g["rules"] = [r for r in g["rules"] if r["id"] != want]
        save(path, g)
    print("saved; every chat reads it within seconds")


def inbox_path():
    return os.path.join(data_dir(), "shared", "inbox.json")


def load_inbox():
    path = inbox_path()
    if not os.path.exists(path):
        return {"version": 1, "rev": 0, "updated": "", "writer": "", "nextId": 1, "items": []}
    return load(path)


PRIORITIES = ("high", "medium", "low")


def priority_rank(i: dict) -> int:
    """0 for high, 1 medium, 2 low, 3 none: the order the Inbox is listed in."""
    p = i.get("priority")
    return PRIORITIES.index(p) if p in PRIORITIES else len(PRIORITIES)


def inbox_line(i):
    due = f" — {i['priority']} priority" if i.get("priority") in PRIORITIES else ""
    due += f" — due {i['due']}" if i.get("due") else ""
    due += f" #{i['tag']}" if i.get("tag") else ""
    src = (i.get("from") or {}).get("title", "?")
    return f"{i['id']:>4} {i.get('for', 'user'):<6} {i['status']:<7} {i['title']}{due} — from \"{src}\""


INBOX_FIELDS = {"for", "due", "detail", "tag", "priority"}
INBOX_STATUS = {"done": "done", "drop": "dropped", "reopen": "todo"}
DONE_KEEP = 50


def swap_inbox() -> None:
    """The plugin's save. Reads {"was", "now"} from stdin and writes "now" only if the
    Inbox still holds "was" (null: no file yet). Exits 3 when someone saved in between."""
    sent = json.loads(sys.stdin.buffer.read())
    path = inbox_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            with open(path, encoding="utf-8", newline="") as f:
                was = f.read()
        except FileNotFoundError:
            was = None
        if was != sent["was"]:
            sys.exit(3)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".inbox-")
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
            f.write(sent["now"])
        os.replace(tmp, path)


def inbox(args):
    """List, add to or close items of the Inbox every chat shares, under a flock."""
    if args.action == "list":
        ib = load_inbox()
        items = ib.get("items", [])
        shown = sorted((i for i in items if (args.all or i.get("status") == "todo") and (not args.tag or i.get("tag") == args.tag.lstrip("#").lower())), key=priority_rank)
        print(f"Inbox ({len([i for i in items if i.get('status') == 'todo'])} open)  [{inbox_path()}]")
        for i in shown:
            print(inbox_line(i))
        return
    if args.action == "swap":
        swap_inbox()
        return
    if not args.rest:
        sys.exit("inbox add needs a title; done, drop and reopen need an id (I3)")
    path = inbox_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        ib = load_inbox()
        items = ib.setdefault("items", [])
        if args.action == "add":
            pairs = {}
            for p in args.rest[1:]:
                if "=" not in p:
                    sys.exit(f"expected key=value, got {p!r}")
                k, v = p.split("=", 1)
                if k not in INBOX_FIELDS:
                    sys.exit(f"unknown field {k!r}; one of {sorted(INBOX_FIELDS)}")
                pairs[k] = v.strip()
            if "tag" in pairs:
                pairs["tag"] = pairs["tag"].lstrip("#").lower()
                if pairs["tag"] and not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,23}", pairs["tag"]):
                    sys.exit("tag: lowercase letters, digits and dashes, up to 24 characters")
            if "priority" in pairs:
                pairs["priority"] = {"med": "medium", "normal": "medium", "none": ""}.get(pairs["priority"].lower(), pairs["priority"].lower())
                if pairs["priority"] and pairs["priority"] not in PRIORITIES:
                    sys.exit("priority must be high, medium or low")
            who = pairs.pop("for", "user")
            if who not in ("user", "claude"):
                sys.exit("for must be user (a reminder for you) or claude (work for Claude later)")
            n = int(ib.get("nextId", 1))
            i = {"id": f"I{n}", "title": args.rest[0], "for": who, "status": "todo",
                 "from": {"session": "", "title": args.source}, "created": now(), "updated": now(),
                 **{k: v for k, v in pairs.items() if v}}
            ib["nextId"] = n + 1
            items.append(i)
            text = f'added from "{args.source}"'
        else:
            want = args.rest[0].lstrip("#").upper()
            match = [i for i in items if i["id"] == want]
            if not match:
                sys.exit(f"no inbox item {want}")
            i = match[0]
            old, i["status"] = i.get("status"), INBOX_STATUS[args.action]
            text = f"{old} -> {i['status']}"
        i.setdefault("log", []).append({"at": now(), "by": "external", "text": text})
        i["log"] = i["log"][-20:]
        i["updated"] = now()
        finished = sorted((x for x in items if x.get("status") != "todo"), key=lambda x: x.get("updated", ""), reverse=True)
        old_ids = {x["id"] for x in finished[DONE_KEEP:]}
        ib["items"] = [x for x in items if x["id"] not in old_ids]
        ib["writer"] = f"cli:{os.getpid()}"
        save(path, ib)
    print(inbox_line(i))
    print("saved; every chat's sidebar shows it within seconds")


def reminders(args):
    """One round of the Apple Reminders sync; prints what it did as JSON."""
    import parklist_reminders

    report = parklist_reminders.guarded_sync(data_dir(), args.list, min_seconds=args.min_seconds)
    if report is None:
        print(json.dumps({"skipped": True}))
        return
    print(json.dumps(report))
    if report.get("error"):
        sys.exit(1)


def later(args):
    """Scheduled Claude runs for Inbox items parked for Claude."""
    import parklist_later

    d = data_dir()
    if args.action == "list":
        ib = load_inbox()
        runs = [i for i in ib.get("items", []) if i.get("run")]
        for i in runs:
            r = i["run"]
            print(f"{i['id']:>4} {r.get('state', '?'):<9} {i.get('due', ''):<17} {i['title']}")
        if not runs:
            print("no scheduled runs")
        return
    if args.action == "due":
        started = parklist_later.due(d)
        print(json.dumps({"started": started}))
        return
    if not args.id:
        sys.exit(f"later {args.action} needs an Inbox id (I7)")
    if args.action == "approve":
        # Only the person: a macOS dialog they click, which no script can answer for them.
        print(f"Showing a dialog to approve {args.id}...")
        err = parklist_later.approve_with_dialog(d, args.id) or parklist_later.schedule(d, args.id)
    elif args.action == "schedule":
        err = parklist_later.schedule(d, args.id)
    elif args.action == "cancel":
        err = parklist_later.cancel(d, args.id)
    else:
        print(parklist_later.run(d, args.id))
        return
    if err:
        sys.exit(f"{args.id}: {err}")
    print(f"{args.id}: {args.action} ok")


def is_open(i):
    return i.get("status") not in ("done", "dropped")


def line(i):
    crit = i.get("criteria") or []
    c = f" {sum(x.get('state') == 'pass' for x in crit)}/{len(crit)}" if crit else ""
    who = f" ({i['who']})" if i.get("who") else ""
    by = f" waits on {','.join(i['blockedBy'])}" if i.get("blockedBy") else ""
    pick = f' chose "{i["choice"]}"' if i.get("choice") else (f" [{' | '.join(i['options'])}]" if i.get("options") else "")
    return f"{i['id']:>4} {i['section']:<8} {i['status']:<8} {i['title']}{who}{c}{pick}{by}"


def options_of(text):
    """A choice's buttons, as the plugin checks them: 2 to 4 short labels."""
    opts = [o.strip() for o in text.split(",")]
    if any(not o for o in opts) or len(opts) < 2:
        sys.exit("options: 2 or more comma-separated labels")
    if len(opts) > MAX_OPTIONS:
        sys.exit(f"options: at most {MAX_OPTIONS}, and fewer is better")
    long = [o for o in opts if len(o) > MAX_OPTION_LEN]
    if long:
        sys.exit(f"options longer than {MAX_OPTION_LEN} characters: {long}; say what each means in body")
    if len({o.lower() for o in opts}) != len(opts):
        sys.exit("options: each label once")
    return opts


def stamp(i, text):
    i.setdefault("log", []).append({"at": now(), "by": "external", "text": text})
    i["log"] = i["log"][-40:]
    i["updated"] = now()


def parse_pairs(pairs):
    out = {}
    for p in pairs:
        if "=" not in p:
            sys.exit(f"expected key=value, got {p!r}")
        k, v = p.split("=", 1)
        if k not in FIELDS | {"note", "options"}:
            sys.exit(f"unknown field {k!r}; one of {sorted(FIELDS | {'note', 'options'})}")
        if k == "status" and v not in STATUSES:
            sys.exit(f"status must be one of {sorted(STATUSES)}")
        out[k] = v
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("-s", "--session")
    sub = ap.add_subparsers(dest="cmd", required=True)
    ls = sub.add_parser("list")
    ls.add_argument("--all", action="store_true")
    g = sub.add_parser("get")
    g.add_argument("id")
    st = sub.add_parser("set")
    st.add_argument("id")
    st.add_argument("pairs", nargs="+")
    st.add_argument("--wake", action="store_true")
    ib = sub.add_parser("inbox", help="the Inbox every chat shares")
    ib.add_argument("action", nargs="?", default="list", choices=["list", "add", "done", "drop", "reopen", "swap"])
    ib.add_argument("rest", nargs="*", help='add: "title" [due=...] [for=user|claude] [detail=...] [tag=...] [priority=high|medium|low]; done/drop/reopen: I3')
    ib.add_argument("--all", action="store_true", help="list: include finished items")
    ib.add_argument("--tag", help="list: only items with this tag")
    ib.add_argument("--from", dest="source", default="todo.py", help="add: where the item came from (default todo.py)")
    rm = sub.add_parser("reminders", help="mirror the Inbox to Apple Reminders (macOS)")
    rm.add_argument("action", choices=["sync"])
    rm.add_argument("--list", required=True, help="the Reminders list to use; made if missing")
    rm.add_argument("--min-seconds", type=float, default=0, help="skip if the last round was this recent")
    lt = sub.add_parser("later", help="scheduled Claude runs for Inbox items parked for Claude")
    lt.add_argument("action", choices=["list", "approve", "schedule", "due", "run", "cancel"])
    lt.add_argument("id", nargs="?")
    gd = sub.add_parser("guidance")
    gd.add_argument("action", nargs="?", default="show", choices=["show", "add", "rm"])
    gd.add_argument("text", nargs="?", default="")
    ad = sub.add_parser("add")
    ad.add_argument("section", help="claude, user, waiting, external, or a custom section id")
    ad.add_argument("title")
    ad.add_argument("pairs", nargs="*")
    ad.add_argument("--wake", action="store_true")
    a = ap.parse_args()

    if a.cmd == "inbox":
        inbox(a)
        return

    if a.cmd == "reminders":
        reminders(a)
        return

    if a.cmd == "later":
        later(a)
        return

    if a.cmd == "guidance":
        if a.action != "show" and not a.text:
            sys.exit("guidance add needs the rule's text; rm needs its id")
        guidance(a)
        return

    path = pick(a.session)
    if a.cmd in ("list", "get"):
        db = load(path)
        items = db.get("items", [])
        if a.cmd == "list":
            print(f"{db.get('title', '')} — {db.get('goal', '')}  [{path}]")
            for i in items:
                if a.all or is_open(i):
                    print(line(i))
        else:
            want = a.id.lstrip("#").upper()
            match = [i for i in items if i["id"] == want]
            if not match:
                sys.exit(f"no item {want}")
            print(json.dumps(match[0], indent=1))
        return

    with open(path + ".lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        db = load(path)
        items = db.setdefault("items", [])
        pairs = parse_pairs(a.pairs)
        note = pairs.pop("note", "")
        if a.cmd == "set":
            want = a.id.lstrip("#").upper()
            match = [i for i in items if i["id"] == want]
            if not match:
                sys.exit(f"no item {want}")
            i = match[0]
            if "options" in pairs:
                sys.exit("change a choice's options from the chat (mcp__todo__update), so the person is asked again")
            old = i.get("status")
            i.update(pairs)
            what = f"{old} -> {i['status']}" if i.get("status") != old else "updated"
            text = f"{what}{': ' + note if note else ''}"
        else:
            valid = BUILTIN + [s["id"] for s in db.get("sections", []) + load_guidance().get("sections", [])]
            if a.section not in valid:
                sys.exit(f"no section {a.section!r}; one of {', '.join(valid)}")
            kind = KIND.get(a.section, "note")
            if "options" in pairs:
                if a.section != "user":
                    sys.exit("options are for a choice in the user section")
                pairs["options"] = options_of(pairs["options"])
                kind = "choice"
            n = int(db.get("nextId", 1))
            i = {"id": f"T{n}", "section": a.section, "kind": kind,
                 "title": a.title, "status": STATUS.get(a.section, "todo"),
                 "created": now(), "updated": now(), **pairs}
            db["nextId"] = n + 1
            items.append(i)
            text = f"added from outside the chat{': ' + note if note else ''}"
        stamp(i, text)
        i["unseen"] = "; ".join(x for x in (i.get("unseen"), text) if x)
        if a.wake:
            i["wake"] = True
        save(path, db)
        print(line(i))


if __name__ == "__main__":
    main()
