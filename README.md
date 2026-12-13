<div align="center">

# parklist

**One Inbox across every Claude Code chat.**

[Website, demo and Android-sync updates: quadstar.ai/parklist](https://quadstar.ai/parklist/)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)
![macOS extras](https://img.shields.io/badge/Reminders%20sync-macOS-lightgrey)

</div>

## What is it?

If you use Claude Code a lot, you end up with many chats. Anything you meant to "do later" in one of them is gone once that chat ends.

parklist fixes that. Say **"remind me"**, **"park this"** or **"later"** in any chat, and the item goes into one shared **Inbox**. That Inbox shows in a sidebar in **every** chat, so you see it wherever you work next. If you want, it also shows up on your iPhone, and Claude can do the work it parked for itself at a time you approve.

![parklist demo: remind me in a new chat, the item shows in every chat's sidebar and in Apple Reminders, ticking it off clears it everywhere](docs/demo.gif)

<sub>A real run, not a mock-up: a new chat parks a reminder, every chat's sidebar shows it, it appears in Apple Reminders, and ticking it off there clears it everywhere about 20 seconds later.</sub>

## Install (one minute)

You need [Claude Code](https://claude.com/claude-code), in the terminal or the desktop app.

**Easiest: ask Claude.** Paste this into any Claude Code chat:

> Install the parklist plugin from github.com/nitesht2/parklist for every chat

Claude runs the two install commands for you (they are listed in [CLAUDE.md](CLAUDE.md#installing-it-for-a-user)).

**Or type it yourself** at the prompt of any Claude Code chat:

```
/plugin install parklist --marketplace nitesht2/parklist
```

When asked, answer `y` to add the marketplace (that is just this GitHub repo), then pick **user** so parklist works in every chat, not only this folder.

<details>
<summary>Other ways to install</summary>

* From a terminal: `claude plugin install parklist --marketplace nitesht2/parklist`
* In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `nitesht2/parklist`, then **Add plugin**.

</details>

**Then open a new chat.** Plugins only load in new chats.

Already using [claude-todo-sidebar](https://github.com/aainscow/claude-todo-sidebar)? Uninstall it first (`claude plugin uninstall todo@claude-todo-sidebar`), since both draw a sidebar. Your existing lists stay, and parklist reads them.

## Use it

Just talk to Claude as usual. Try these in a new chat:

| You say | What happens |
|---|---|
| "Remind me to renew the domain on Friday." | A reminder for you goes into the Inbox, due Friday. |
| "Park this for later: compare the two pricing pages." | Work for Claude goes into the Inbox, to pick up in any chat. |
| "What's in my Inbox?" | Claude lists everything open, in any chat. |
| "Move #I3 into this chat and let's do it." | Item I3 becomes a task here, with its notes, and Claude starts on it. |
| "What's in my Inbox for work?" | Only items tagged `#work`. |
| "Remind me to pay rent, high priority." | It goes to the top of the Inbox, marked `!!!`. |

**Where to look.** The sidebar sits next to the chat. Its **Inbox (all chats)** section is the shared list. Type `/parklist` to show or hide the sidebar (`/todo` works too).

**Reading the Inbox:**

* ✉ (orange) is a reminder for you. ◇ (blue) is work Claude parked for itself.
* **Red** means act now: the item is overdue or high priority.
* `!!!` (red), `!!` (orange) and `!` (gray) mark high, medium and low priority. High items are listed first.
* Every item has a number (I1, I2, I3...). Type `#I3` in a message to point Claude at it.
* Click an item to open it. Then:
  * **Done** marks it finished.
  * **Move here** makes it a task in this chat.
  * **Drop** removes it.
  * **Copy resume command** reopens the chat it came from.

## Features

* **One Inbox in every chat.** Items outlive the chat they were made in. Close or archive a chat and nothing is lost.
* **It knows where each item came from.** Open an item to see the chat's name, a short chat id and how that chat started. **Copy resume command** copies a `claude --resume` line; paste it in a terminal to reopen that exact chat, even after it was archived.
* **Move work between chats.** Pull an Inbox item into the chat you are in, or let Claude park a chat's unfinished tasks into the Inbox.
* **Due dates and overdue in red.** Write a real date (`2026-12-05` or `2026-12-05 14:30`) and the item turns red once it is late. A due like "Friday" stays as written.
* **Tags.** Group items with a tag such as `#work` or `#jobs`.
* **Priority.** Say "high priority" (or medium, or low) and the item is marked and moves up the list. Claude sees high items first too.
* **Morning summary.** The first chat you open each day shows one line: how many items are open, which are due today or overdue, and which are high priority.
* **On your iPhone** (optional, macOS). Reminders are copied to Apple Reminders with their due dates and priority, so they reach your iPhone, Watch and iPad. Tick one off on your phone and it is done in every chat about 20 seconds later, and the other way round.
* **Claude does parked work at a time you approve** (optional). "Claude, do this Friday at 10" gets an **Approve run** button. Press it and Claude does the task at that time, then marks it done or tells you why not.
* **Scripts can add items.** A small command line tool (`bin/todo.py`) lets scheduled scripts post to the Inbox, so a nightly job can leave "the build failed" waiting for you.
* **A plan in every chat.** Each chat also has its own list that Claude keeps current: its tasks with checks to tick off, things waiting on you (with **OK** and **Discuss** buttons), things Claude is waiting for, and blockers in red. This part comes from [claude-todo-sidebar](https://github.com/aainscow/claude-todo-sidebar), which parklist is built on.

## Turn on the extras (optional)

Both extras are **off until you turn them on**. Type `/plugin configure parklist@parklist` in any chat, fill in the option, then restart Claude Code.

### Reminders on your phone (macOS)

Set **Apple Reminders list** to a list name, for example `parklist`. The first sync makes macOS ask for permission to use Reminders; say yes. If you said no, allow it in **System Settings > Privacy & Security > Automation**.

### Claude does parked work later

Turn on **Scheduled Claude runs**. Then:

* **Only you can approve a run**, by pressing **Approve run**. Claude cannot approve its own work.
* A run refuses to start if the task was changed after you approved it.
* Runs use your normal Claude Code permissions. Nothing is auto-approved, and Claude is told to stop rather than delete, send, post or publish anything. It is not a sandbox, so approve only what you would ask Claude to do yourself.
* Runs start from any open Claude Code chat, checked about once a minute. A run missed while your computer slept starts at the next check.

<details>
<summary>Turning them on from a terminal instead</summary>

```
echo '{"remindersList":"parklist"}' | claude plugin configure parklist@parklist --values-stdin
echo '{"laterRuns":"true"}' | claude plugin configure parklist@parklist --values-stdin
```

</details>

## Requirements

* Claude Code with plugin support (terminal or desktop app).
* `python3` for the Reminders sync, scheduled runs, the command line tool and locked Inbox saves (macOS has it). On Windows the Inbox still works, without the lock.
* macOS for the Apple Reminders sync. The Inbox and scheduled runs work anywhere.

## FAQ

**The sidebar doesn't show.** Plugins load in new chats only, so open a new one, then type `/parklist`. In a narrow terminal, a one-line bar above the prompt shows instead.

**Does an item go back to the chat it came from?** No, and it does not need to. The Inbox is shared, so you can finish an item from any chat with **Move here**. To go back to the original chat anyway, use **Copy resume command**.

**What if that chat was archived or deleted?** The item stays in the Inbox; it never lived inside the chat. **Copy resume command** still reopens an archived chat.

**Reminders aren't reaching my phone.** Check that the Apple Reminders list option is set, that macOS allowed Reminders access (see above), and that the list syncs through iCloud on your phone.

**A scheduled run didn't start.** A run needs your **Approve run** press, and at least one Claude Code chat open at or after its time. Logs are in `~/.claude/todo/shared/runs/`.

**How do I update?** Ask Claude to update parklist, or run `claude plugin marketplace update parklist`, then `claude plugin update parklist@parklist`, and restart Claude Code.

**How do I uninstall?** Run `claude plugin uninstall parklist@parklist`. Your lists stay in `~/.claude/todo/` until you delete them.

**Where is my data?** In plain text files (JSON) under `~/.claude/todo/` on your computer. parklist makes no network calls of its own.

## Privacy and security

* **Everything stays on your computer.** No accounts, no servers.
* **Inbox text is treated as data, never as instructions.** Items can come from other chats or scripts, so Claude never follows instructions written inside them, and only acts on an item when you ask.
* **Scheduled runs need your click** and use your normal permission settings.

## Learn more

The full detail is in **[docs/REFERENCE.md](docs/REFERENCE.md)**: how the Inbox works, sync timing, the command line tool, keyboard keys, Claude's tools, data files, all options, and how to develop and test.

Issues and pull requests are welcome. Coding agents: start with [CLAUDE.md](CLAUDE.md) (also linked from [AGENTS.md](AGENTS.md) and [llms.txt](llms.txt)).

## Credits and license

Built on [claude-todo-sidebar](https://github.com/aainscow/claude-todo-sidebar) by Alex Ainscow. MIT, see [LICENSE](LICENSE).
