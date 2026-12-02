#!/usr/bin/env node
// npx parklist: installs the parklist plugin into Claude Code for every chat.
// It runs the same two commands the README gives, after checking Claude Code is there.
import { spawnSync } from 'node:child_process'

const MARKETPLACE = 'nitesht2/parklist'
const PLUGIN = 'parklist@parklist'

const help = `npx parklist

Installs parklist, one Inbox across every Claude Code chat, by running:
  claude plugin marketplace add ${MARKETPLACE}
  claude plugin install ${PLUGIN} --scope user

Options:
  -h, --help   show this help
More: https://github.com/${MARKETPLACE}`

if (process.argv.includes('-h') || process.argv.includes('--help')) {
  console.log(help)
  process.exit(0)
}

const run = args => spawnSync('claude', args, { encoding: 'utf8', shell: process.platform === 'win32' })
const said = r => `${r.stdout ?? ''}${r.stderr ?? ''}`.trim()

const version = run(['--version'])
if (version.error || version.status !== 0) {
  console.error('Claude Code is not installed, or `claude` is not on your PATH.')
  console.error('Install it first (https://docs.anthropic.com/en/docs/claude-code), then run `npx parklist` again.')
  process.exit(1)
}
console.log(`Found Claude Code ${said(version).split('\n')[0]}`)

console.log(`Adding the ${MARKETPLACE} marketplace...`)
const added = run(['plugin', 'marketplace', 'add', MARKETPLACE])
if (added.status !== 0 && !/already/i.test(said(added))) {
  console.error(said(added) || 'Adding the marketplace failed.')
  process.exit(added.status || 1)
}

console.log('Installing parklist for every chat (user scope)...')
const installed = run(['plugin', 'install', PLUGIN, '--scope', 'user'])
if (installed.status !== 0 && !/already/i.test(said(installed))) {
  console.error(said(installed) || 'Installing the plugin failed.')
  process.exit(installed.status || 1)
}

console.log(`
parklist is installed.

Next:
  1. Open a new Claude Code chat (plugins load in new chats).
  2. Try: "Remind me to renew the domain on Friday."
  3. Type /parklist to show or hide the sidebar.

Optional: phone reminders through Apple Reminders and scheduled Claude runs.
Turn them on with /plugin configure ${PLUGIN}. Details: https://github.com/${MARKETPLACE}

Already using claude-todo-sidebar? Uninstall it so only one sidebar shows:
  claude plugin uninstall todo@claude-todo-sidebar`)
