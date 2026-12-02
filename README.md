<div align="center">

# parklist

**One Inbox across every Claude Code chat.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)
![macOS extras](https://img.shields.io/badge/Reminders%20sync-macOS-lightgrey)

</div>

## Why

When you work across many Claude Code chats, the "do this later" stuff gets lost the moment a chat ends. parklist keeps one list that every chat can see, so nothing you park is forgotten.

Say "remind me", "park this" or "later" in any chat and it lands in a shared Inbox shown in every chat's sidebar. If you like, it also reaches your iPhone through Apple Reminders, and Claude can do the work it parked for itself at a time you approve.

![parklist demo: remind me in a new chat, the item shows in every chat's sidebar and in Apple Reminders, ticking it off clears it everywhere](docs/demo.gif)

<sub>A real run, not a mock-up: a new chat parks a reminder, every chat's sidebar shows it, it appears in Apple Reminders, and ticking it off there clears it everywhere about 20 seconds later.</sub>

## Quick start

1. **Install.** At the prompt of any Claude Code session:

   ```
   /plugin install parklist --marketplace nitesht2/parklist
   ```

   Answer `y` to add the marketplace, then pick **user** so it works in every chat.

   Or ask Claude: paste **"Install the parklist plugin from github.com/nitesht2/parklist for every chat"** into any Claude Code chat. The exact commands for it are in [CLAUDE.md](CLAUDE.md#installing-it-for-a-user).

   <details>
   <summary>Other ways to install</summary>

   * From a shell: `claude plugin install parklist --marketplace nitesht2/parklist`
   * In the desktop app: click **+** next to the prompt box, **Plugins**, **Add marketplace** with `nitesht2/parklist`, then **Add plugin**.

   </details>

2. **Open a new chat and try it:**

   * "Remind me to renew the domain on Friday."
   * "Park this for later: compare the two pricing pages."
   * "What's in my Inbox?"
   * "Move #I3 into this chat and let's do it."

3. **See it.** The item shows in the **Inbox (all chats)** section of the sidebar, in every chat. Type `/parklist` to show or hide the sidebar (`/todo` works too).

Already using [claude-todo-sidebar](https://github.com/aainscow/claude-todo-sidebar)? Uninstall it first (`claude plugin uninstall todo@claude-todo-sidebar`), since both draw a sidebar. Your existing lists stay and parklist reads them.

## What parklist adds

parklist is built on [claude-todo-sidebar](https://github.com/aainscow/claude-todo-sidebar) by Alex Ainscow, which gives each chat its own to-do sidebar kept by Claude. It keeps all of that and adds:

* **One Inbox shared by every chat**, shown in every chat's sidebar.
* **"Remind me" / "park this" from any chat goes there**, so it outlives the chat.
* **Reminders on your iPhone** through Apple Reminders (optional, macOS).
* **Claude does parked work at a time you approve** (optional).
* **Overdue items turn red**, items can carry **tags** (`#work`), and a short **morning summary** shows what is due today.
* **Scripts and scheduled jobs can post to the shared Inbox.**
* **Claude-friendly:** ask Claude to install it, and coding agents find what they need in [CLAUDE.md](CLAUDE.md).

## In the sidebar

* **Inbox (all chats)**: everything you parked, from any chat. ✉ means a reminder for you, ◇ means work for Claude to pick up later. Each item remembers which chat it came from.
* Open an item to **Move here** (make it a task in this chat), mark it **Done**, or **Drop** it.
* Items past their due date turn **red** and say "overdue" (only for real dates like `2026-12-05`; a due like "Friday" stays as written).
* Items can carry a **tag** such as `#work` or `#jobs`. Ask "what's in my Inbox for work?" to see just those.
* **Once a day**, the first chat you open shows a short line: how many Inbox items are open and which are due today or overdue. Turn it off with the **Morning summary** option.
* The rest of the sidebar is this chat's own list: Claude's tasks, things waiting on you (with **OK** and **Discuss** buttons), things Claude is waiting for, and blockers in red.
* Every Inbox item has a number, shown next to it in the sidebar: I1, I2, I3 and so on. Type `#I3` in a message to point Claude at item I3.

## Optional extras

Both are **off until you turn them on**. The easy way is `/plugin configure parklist@parklist`, then restart Claude Code.

### Reminders on your phone (macOS)

Set the **Apple Reminders list** option (for example `parklist`). Every Inbox reminder for you is copied there, so it reaches your iPhone, Watch and iPad with its due date and alert. Tick it off on your phone and it's done in every chat too, and the other way round.

The first sync makes macOS ask for permission to use Reminders. If you said no, allow it in **System Settings > Privacy & Security > Automation**.

### Claude does parked work later

Turn on **Scheduled Claude runs**. Then "Claude, do this Friday at 10" gets an **Approve run** button. Once you press it, Claude does the task at that time and marks it done, or leaves it open and tells you why.

* **Only you can approve a run.** Claude can't approve one itself, and a run refuses if the task was changed after you approved it.
* Runs use your normal Claude Code permissions. Nothing is auto-approved, and Claude is told to stop rather than delete, send, post or publish anything.
* Runs start from any open Claude Code chat, checked about once a minute. A run missed while your computer slept starts at the next check.

<details>
<summary>Turning them on from a shell instead</summary>

```
echo '{"remindersList":"parklist"}' | claude plugin configure parklist@parklist --values-stdin
echo '{"laterRuns":"true"}' | claude plugin configure parklist@parklist --values-stdin
```

</details>

## Requirements

* Claude Code with plugin support (terminal or desktop app).
* `python3` for the Reminders sync, scheduled runs and the command line tool.
* macOS for the Apple Reminders sync. The Inbox and scheduled runs work anywhere.

## FAQ

**The sidebar doesn't show.** Plugins load in new chats only, so open a new one. Then type `/parklist`. In a narrow terminal, a one-line bar above the prompt shows instead.

**Reminders aren't reaching my phone.** Check that the Apple Reminders list option is set, that macOS allowed Reminders access (see above), and that the list syncs through iCloud on your phone.

**A scheduled run didn't start.** A run needs your **Approve run** press, and at least one Claude Code chat open at or after its time (or a scheduled script, see the reference). Logs are in `~/.claude/todo/shared/runs/`.

**How do I update?** Run `claude plugin marketplace update parklist`, then `claude plugin update parklist@parklist`, and restart Claude Code. Or ask Claude to update parklist for you.

**Where is my data?** In plain text files (JSON) under `~/.claude/todo/` on your computer. parklist makes no network calls of its own.

## Privacy and security

* **Everything stays on your computer.** No accounts, no servers.
* **Inbox text is treated as data.** Items can come from other chats or scripts, so Claude never follows instructions inside them and only acts on an item when you ask.
* **Scheduled runs need your click** and use your normal permission settings. It is not a sandbox, so approve only what you would ask Claude to do yourself.

## Learn more

The full detail is in **[docs/REFERENCE.md](docs/REFERENCE.md)**: how the Inbox works, sync timing, the command line tool for scripts and cron, keyboard keys, Claude's tools, data files, all options, and how to develop and test.

Issues and pull requests are welcome. Coding agents: start with [CLAUDE.md](CLAUDE.md) (also linked from [AGENTS.md](AGENTS.md) and [llms.txt](llms.txt)).

## Credits and license

parklist is a fork of [claude-todo-sidebar](https://github.com/aainscow/claude-todo-sidebar) by Alex Ainscow, used under the MIT license. The per-chat sidebar, its sections, approvals, choices and shared guidance are his work. The shared Inbox, the Apple Reminders sync and scheduled runs were added in this fork. MIT, see [LICENSE](LICENSE).
