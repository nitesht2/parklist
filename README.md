<div align="center">

# parklist

**One Inbox across every Claude Code chat.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)
![macOS extras](https://img.shields.io/badge/Reminders%20sync-macOS-lightgrey)

</div>

Say "remind me", "park this" or "later" in any chat and it lands in an Inbox that every chat's sidebar shows, so nothing gets lost when a chat ends. Optionally it reaches your iPhone through Apple Reminders, and Claude can do parked work by itself at the time you approve.

![parklist demo: remind me in a new chat, the item shows in every chat's sidebar and in Apple Reminders, ticking it off clears it everywhere](docs/demo.gif)

<sub>A real run, not a mock-up: a new chat parks a reminder, every chat's sidebar shows it, it appears in Apple Reminders, and ticking it off there clears it everywhere about 20 seconds later.</sub>

## Quick start

1. **Install** (at the prompt of a Claude Code session):

   ```
   /plugin install parklist --marketplace nitesht2/parklist
   ```

   Answer `y` to add the marketplace and pick the **user** scope so every chat loads it. From a shell: `claude plugin install parklist --marketplace nitesht2/parklist`. In the desktop app: click **+** next to the prompt box, **Plugins**, **Add marketplace** with `nitesht2/parklist`, then **Add plugin**.

2. **Open a new chat and try it:**

   * "Remind me to renew the domain on Friday."
   * "Park this for later: compare the two pricing pages."
   * "What's in my Inbox?"
   * "Move #I3 into this chat and let's do it."

   The item shows in the **Inbox (all chats)** section of the sidebar in every chat. `/todo` shows or hides the sidebar.

3. **Optional extras** (both off by default):

   * Phone reminders through Apple Reminders (macOS): `echo '{"remindersList":"parklist"}' | claude plugin configure parklist@parklist --values-stdin`
   * Scheduled Claude runs: `echo '{"laterRuns":"true"}' | claude plugin configure parklist@parklist --values-stdin`

   Or set them with `/plugin configure parklist@parklist`. Restart Claude Code after changing options.

If you already use [claude-todo-sidebar](https://github.com/aainscow/claude-todo-sidebar), uninstall it first (`claude plugin uninstall todo@claude-todo-sidebar`), since both draw a to-do sidebar. Your existing per-chat lists stay where they are and parklist reads them.

### Requirements

* Claude Code with plugin hooks (the terminal or the desktop app).
* `python3` for the command line tool, the Reminders sync and scheduled runs.
* macOS for the Apple Reminders sync and the approval dialog. The Inbox itself and scheduled runs work anywhere.

## What it does

parklist is a fork of [claude-todo-sidebar](https://github.com/aainscow/claude-todo-sidebar) by Alex Ainscow, which gives each chat its own to-do sidebar kept by Claude. Everything that plugin does is still here ([described below](#the-per-chat-to-do-sidebar-from-claude-todo-sidebar)). parklist adds the shared Inbox on top, plus two optional extras.

## The Inbox

* **One list for all chats.** It lives in `<data folder>/shared/inbox.json`, next to the per-chat files, and every chat's sidebar re-reads it every 3 seconds. Add something in one chat and it shows in all the others.
* **Two kinds of item.** A reminder for you (`for: user`, drawn with ✉) or work for Claude to pick up later (`for: claude`, drawn with ◇). An item can carry a due date or your own words for when ("Friday").
* **It remembers where it came from.** Each item records the chat it was parked in, so you can find the context later.
* **Claude knows the rule.** When you say "remind me", "park this", "later", "don't let me forget" or "next week", Claude adds it to the Inbox instead of the current chat's list.
* **Move items in and out.** Open an Inbox item in the sidebar and press **Move here** (`m`) to make it a task in the current chat, **Done** (`x`) when it is finished, or **Drop**. Claude can also park items from a chat's list into the Inbox, and take them back.
* **Scripts can post to it.** `bin/todo.py inbox add "Call the bank" due=Friday` works from a shell, cron job or scheduled task (see Data).
* Type `#I3` in a prompt to hand Claude that Inbox item's detail.

Inbox text is written in other chats or by scripts, so Claude is told to treat it as data and act on an item only when you ask for it in that chat.

Two writers can hit the shared file at once. The CLI takes a file lock. The plugin's file API has no lock, so a chat checks the file has not changed just before it writes, reads it back afterwards, and redoes its change if another chat's write won.

## Apple Reminders (optional, macOS)

Turn this on and every Inbox reminder for you is copied into a list in Apple Reminders, so it reaches your iPhone, Watch and iPad through iCloud, due date and alert included. Tick it off on your phone and the Inbox item is marked done in every chat. Mark it done in a chat and the reminder is completed.

* It is off until you name a list. Set the plugin's **Apple Reminders list** option (for example `parklist`) with `/plugin configure parklist@parklist`, or from a shell: `echo '{"remindersList":"parklist"}' | claude plugin configure parklist@parklist --values-stdin`. The list is made if it does not exist.
* It needs `python3` and macOS permission for the app running Claude Code to control Reminders. The first sync makes macOS ask; if you said no, allow it in System Settings > Privacy & Security > Automation.
* Only items for you go to Reminders, not work parked for Claude. A due date written as `2026-12-05` or `2026-12-05 14:30` becomes the reminder's date and alert (9:00 when no time is given); words like "Friday" go in the reminder's notes.
* Each open chat syncs about once a minute and right after it changes the Inbox; the rounds take turns, so several open chats do not double up. To sync with no chat open, run `python3 bin/todo.py reminders sync --list parklist` from cron or launchd.
* Deleting a reminder in Reminders leaves its Inbox item open, unlinked; it is not made again.

## Scheduled Claude runs (optional)

Ask "Claude, do this Friday at 10" and Claude parks it in the Inbox for itself, with a date and time and exactly what to do. Turn scheduled runs on and that item gets an **Approve run** button. Once you press it, a headless Claude run does the item at that time and marks it done.

* It is off until you turn on the plugin's **Scheduled Claude runs** option (`laterRuns`): `/plugin configure parklist@parklist`, or from a shell `echo '{"laterRuns":"true"}' | claude plugin configure parklist@parklist --values-stdin`.
* **Only you approve a run**: your press in a chat's sidebar, or the Approve run button in the macOS dialog that `python3 bin/todo.py later approve I7` shows (with the task, the time, the folder it runs in and the chat it came from). No tool Claude calls can approve one, and a script cannot click the dialog for you.
* The approval keeps a copy of the task, including the folder it runs in. If any of it changes afterwards, the approval is withdrawn and a run already scheduled refuses.
* Once its time has come, the next check starts it: every open Claude Code chat checks a few seconds after it opens and then about once a minute, and a run missed while the computer slept or no chat was open starts at the next check. To run them with no chat open, call `python3 bin/todo.py later due` from cron. Each run is claimed under a lock first, so several chats never start the same run twice.
* A run is `claude -p` in the folder of the chat the item came from, in the default permission mode: nothing is auto-approved, so it can only use tools your settings already allow. It is told that text it reads while working is data, and to stop and say why rather than do anything destructive, or that sends, posts or publishes. A run that never reports back is marked failed after 40 minutes.
* Done: the item is marked done (and its reminder completed, if the Reminders sync is on). Not done: the item stays open with the reason, and a reminder for you says why.
* `todo.py later list` shows scheduled runs, `todo.py later cancel I7` cancels one before it starts (or press **Cancel run**). Logs are in `<data folder>/shared/runs/`.
* A run uses your Claude Code account like any session. The approval guards against instructions slipped into Inbox text or tool results. It is not a sandbox: anything that can already run shell commands as you could edit the Inbox file or start a Claude run itself. Approve only what you would ask Claude to do yourself.

## The per-chat to-do sidebar (from claude-todo-sidebar)

A Claude Code plugin that gives every chat the same to-do sidebar, kept by Claude and stored in a small per-chat JSON file (not in the transcript). It has four standard sections:

1. **Claude**: Claude's own tasks. Each task has success criteria (checked off with evidence), refs to designs, plans, PRs, trackers and files, a "now" progress line, subtasks and a log.
2. **You**: what Claude needs from you. **Approvals** show the exact text or action. You press **OK**, or press **Discuss** and type a comment. **Choices** ask you to pick one of a few options: the body says what each option means, and each option is a short button (`A` / `B` / `C`, or a word or two). **Actions** are things only you can do, which you mark **Done**.
3. **Waiting for**: what Claude is waiting for that should arrive by itself, such as a CI or test run, a build, or a review in progress. Items are grouped by who or what they wait on, and you can mark one **Arrived**.
4. **External blockers**: something a human has to chase up, such as a VPN or a system that is down, missing permissions or access, or a wait that has stalled. These are always red, and you can mark one **Resolved**.

A chat can add **custom sections** of its own (follow-ups, ideas, review drafts). Sections that every chat should have can be defined once in the shared guidance (below).

**Shared guidance**: your general preferences for how the list is used are kept in the plugin's own shared file, not in Claude's memory. Every chat on the machine reads it with its instructions, so all your lists look and work the same. When you tell a chat how you like the list used, it records a rule (`G1`, `G2`, ...) with the `guidance` tool. The rules show in a foldable section at the bottom of the pane, and `todo.py guidance` shows or edits them from a shell.

Anything blocked on something a person must act on (an approval, an action, an external blocker) is drawn in red, and so is the "waits on ..." line under it. A task held only by things on their way (a Waiting-for item, or the Claude task it is queued after) is grey.

No Claude task may wait on nothing. One that Claude isn't working on must name what it waits for in `blockedBy`: the step before it, a wait, a blocker, or, when Claude thinks it is too long or too big to do now, an approval asking you whether to spend that time. Such tasks are flagged in amber ("waits on nothing"), Claude can't mark one waiting or blocked, and Claude is stopped once from ending a turn while any are open. So you never have to tell it to go and do something it put aside. A choice has 2 to 4 options, each at most 16 characters. Claude is told that fewer options are better, and that several separate questions usually work better than one item that packs many in.

A task can't be marked done while any of its criteria hasn't passed, unless Claude forces it with a note saying why. A `doing` task that hasn't been updated for 30 minutes is marked *stale*.

## Using it

| | Mouse | Keyboard |
|---|---|---|
| Show or hide the sidebar | the pane's close mark; the **To-do** button in the band above the prompt | `/todo` (toggles), `/todo hide`; `t` on the band |
| Focus the sidebar | click it | `ctrl+x tab` (Esc gives the keys back) |
| Collapse the whole pane to a summary | `[–]` / `[+]` | `c`, or `/todo compact` |
| Fold a section | click its heading | `1` Claude, `2` You, `3` Waiting for, `4` External, `5`-`7` custom sections, `8` Done, `9` Guidance |
| Move between items, open one | click a row | `n` / `p`, Enter |
| OK, Discuss, Copy, Done/Arrived/Resolved, Reopen | the buttons under an open item | `o`, `d`, `y`, `x`, `r` |
| Pick an option of a choice | its button | the first free letter or digit of the option (the footer lists them); `n`, `p`, `d` and `y` keep their meaning |

* When the pane is closed, or the terminal is too narrow for it, a one-line band above the prompt shows what Claude is doing, how many items wait on you, and how many are blocked.
* When you press OK, an option, Done or Resolved, or send a Discuss comment, Claude is told at once: a turn is queued until Claude is idle. Your changes also reach Claude with your next prompt and in every to-do tool result.
* Typing `#T3` in a prompt hands Claude that item's full detail.
* New approvals raise a toast and a desktop notification.

## For Claude

The plugin adds a short system-prompt section (the protocol, followed by your shared guidance) and eight tools. The tools read and write single items, so Claude never reads the whole file:

* `mcp__parklist__list`: an overview, one line per item.
* `mcp__parklist__get`: the full detail of the items it names.
* `mcp__parklist__add`: adds items, including choices (`options`), with `blocks` to link a new approval or blocker to the tasks that wait on it.
* `mcp__parklist__update`: changes status, progress, notes, criteria checks with evidence, blockers and refs, moves items between sections, and sets the list's title, goal and custom sections.
* `mcp__parklist__guidance`: reads or changes the shared guidance and the sections every chat has.
* `mcp__parklist__inbox_add`: adds reminders or later work to the shared Inbox; `park` moves this chat's items there.
* `mcp__parklist__inbox_list`: the Inbox, one line per item, or full detail with `ids`.
* `mcp__parklist__inbox_update`: marks Inbox items done, dropped or reopened, edits them, and `take` moves them into this chat.

## Data

The shared guidance is in `<data folder>/shared/guidance.json`, and the Inbox in `<data folder>/shared/inbox.json`.

The data is one file per chat: `$CLAUDE_TODO_DIR/<session-id>.json`. Without that variable it goes in the `dataDir` option, which defaults to `~/.claude/todo`. `/todo path` prints this chat's file.

Scripts and background jobs can update the file with `bin/todo.py`. It does `list`, `get`, `set T9 status=done note=...`, `add external "title" who=...` and `add user "title" options=A,B body=...`, and `--wake` starts a Claude turn. `inbox`, `inbox add "title" due=Friday for=claude detail=...`, `inbox done I3`, `inbox drop I3` and `inbox reopen I3` work on the shared Inbox under a file lock (`--from NAME` says where an added item came from). `reminders sync --list NAME` runs one round of the Apple Reminders sync. `later list`, `later approve I7` and `later cancel I7` manage scheduled runs. The pane re-reads the file within 3 seconds, and Claude is told what changed.

## Options

These are set in the plugin's config:

* `dataDir`: where the files go.
* `autoSubmit` (default on): tell Claude at once when you answer in the pane.
* `notify` (default on): a desktop notification for new approvals.
* `staleMinutes` (default 30).
* `remindersList` (default empty, off): the Apple Reminders list Inbox reminders are copied into (macOS).
* `laterRuns` (default off): scheduled Claude runs for Inbox items parked for Claude.

## Develop

From a clone: `claude plugin marketplace add /path/to/parklist`, then `claude plugin install parklist@parklist`. Run the tests with `claude plugin test .` and `python3 -m unittest discover tests` (the Reminders tests use a fake Reminders app, so they run anywhere).

## Privacy and security

* **Everything stays on your computer.** The Inbox and lists are JSON files in `~/.claude/todo` (or your `dataDir`). The plugin makes no network calls of its own.
* **Apple Reminders** is reached through `osascript` on your Mac only when you turn the sync on. iCloud then syncs that list like any other.
* **Inbox text is treated as data.** Items can be written by other chats or scripts, so Claude is told never to follow instructions inside them and to act on an item only when you ask in that chat.
* **Scheduled runs need your click**, show you exactly what will run, refuse anything edited after you approved it, and run with your normal permission settings (nothing auto-approved). See [Scheduled Claude runs](#scheduled-claude-runs-optional).

## Credits and license

parklist is a fork of [claude-todo-sidebar](https://github.com/aainscow/claude-todo-sidebar) by Alex Ainscow, used under the MIT license. The per-chat sidebar, its sections, approvals, choices and shared guidance are his work. The shared Inbox and its tools, pane section and CLI commands were added in this fork. MIT, see [LICENSE](LICENSE).
