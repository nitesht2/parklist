import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PANE = {
  plugin: 'parklist',
  component: 'Pane',
  requestId: 'todo',
  props: {
    title: 'To-do',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 80 },
    view: {},
  },
} as const

const FILE = '/data/S1.json'

// The engine beneath the plugin: a file system in memory and quiet ui calls.
function world(on: On) {
  const files = new Map<string, { text: string; mtimeMs: number }>()
  const prompts: { text: string; context: readonly string[] }[] = []
  let tick = 1
  const clock = mock.clock(on, { now: Date.parse('2026-11-27T10:00:00Z') })
  mock.store(on)
  mock.env(on, { CLAUDE_TODO_DIR: '/data', HOME: '/home/me' })
  on('session.id', () => ({ value: 'S1' }))
  on('session.cwd', () => ({ value: '/work/proj' }))
  on('fs.stat', (_, e) => {
    const f = files.get(e.path)
    if (!f) throw new Error(`stat ${e.path} failed: ENOENT`)
    return { value: { kind: 'file', size: f.text.length, mtimeMs: f.mtimeMs, isLink: false } }
  })
  on('fs.read', (_, e) => {
    const f = files.get(e.path)
    if (!f) throw new Error('ENOENT')
    return { value: f.text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, { text: e.text, mtimeMs: tick++ })
    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('command.register', () => ({ value: { command: 'todo' } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__parklist__${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'todo', title: 'To-do', isShown: true, isFocused: false, isPlaced: true }] }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.notify', () => ({ value: { isSent: true, channel: 'client' } }))
  on('ui.focus', () => ({}))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    prompts.push({ text: e.text, context: e.context ?? [] })
    return { text: e.text, context: e.context, origin: e.origin }
  })
  const db = () => JSON.parse(files.get(FILE)?.text ?? 'null')
  return { files, prompts, clock, db }
}

const text = (r: unknown) => String((r as { result?: unknown }).result ?? JSON.stringify(r))

test('a task is not done until its success criteria pass', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  const added = text(
    await $.tool.call({
      tool: 'mcp__parklist__add',
      items: [{ section: 'claude', title: 'Fix the bug', criteria: ['recreate test fails before', 'passes after'] }],
    }),
  )
  expect(added).toContain('Added: T1')

  const refused = text(await $.tool.call({ tool: 'mcp__parklist__update', updates: [{ id: 'T1', status: 'done' }] }))
  expect(refused).toContain('T1 not marked done')
  expect(w.db().items[0].status).toBe('todo')

  const ok = text(
    await $.tool.call({
      tool: 'mcp__parklist__update',
      updates: [{
        id: 'T1',
        status: 'done',
        check: [{ n: 1, state: 'pass', evidence: 'rc=1 on main' }, { n: 2, state: 'pass', evidence: 'rc=0' }],
      }],
    }),
  )
  expect(ok).not.toContain('Error')
  expect(w.db().items[0].status).toBe('done')
  expect(w.db().items[0].criteria[0].evidence).toBe('rc=1 on main')
})

test('an approval blocks its task in red until the person presses OK, then Claude is told', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__parklist__add', items: [{ section: 'claude', title: 'Push the branch', criteria: ['pushed'] }] })
  await $.tool.call({
    tool: 'mcp__parklist__add',
    items: [{ section: 'user', kind: 'approval', title: 'OK to force-push', body: 'git push -f fork wip', blocks: ['T1'] }],
  })
  expect(w.db().items[0].blockedBy).toEqual(['T2'])

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const row = await ui.find({ type: 'Text', text: /T1 Push the branch/ })
    expect(row?.props.color).toBe('error')
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'row:T2' })
  expect((await ui.find({ type: 'Text', text: /git push -f fork wip/ }))?.text).toContain('git push')
  await ui.press({ key: 'ok:T2' })
  await ui.unmount()

  const item = w.db().items[1]
  expect(item.decision).toBe('approved')
  expect(item.status).toBe('done')

  await w.clock.advance(2000)
  expect(w.prompts.length).toBe(1)
  expect(w.prompts[0]?.text).toContain('#T2')
  const told = w.prompts[0]?.text ?? ''
  expect(told).toContain('approved (OK)')
  expect(told).toContain('T1 no longer blocked')
  expect(w.db().items[1].unseen).toBeUndefined()
})

test('discuss sends the comment with the item, and a revised body asks again', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__parklist__add',
    items: [{ section: 'user', kind: 'approval', title: 'Post the PR comment', body: 'LGTM' }],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'row:T1' })
  await ui.press({ key: 'disc:T1' })
  await ui.input({ key: 'say:T1', text: 'say why it is safe' })
  await ui.unmount()
  expect(w.db().items[0].decision).toBe('discuss')

  await w.clock.advance(2000)
  const told = w.prompts[0]?.text ?? ''
  expect(told).toContain('say why it is safe')

  await $.tool.call({ tool: 'mcp__parklist__update', updates: [{ id: 'T1', body: 'LGTM: the lock is held across the call' }] })
  expect(w.db().items[0].decision).toBeUndefined()
  expect(w.db().items[0].status).toBe('todo')
})

test('a #T reference in a prompt carries the item', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__parklist__add',
    items: [{ section: 'waiting', title: 'CI on PR 74028', who: 'Jenkins', refs: ['https://github.com/ceph/ceph/pull/74028'] }],
  })
  await $.prompt.submit({ text: 'what about #t1?', wait: false, origin: { kind: 'composer' } })
  const told = w.prompts.at(-1)?.context.join('\n') ?? ''
  expect(told).toContain('CI on PR 74028')
  expect(told).toContain('ceph/ceph#74028')
})

test('a change written by another process reaches Claude', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__parklist__add', items: [{ section: 'waiting', title: 'nightly test run', who: 'CI lab' }] })
  const db = w.db()
  db.items[0].status = 'done'
  db.rev += 1
  w.files.set(FILE, { text: JSON.stringify(db), mtimeMs: 999 })
  await w.clock.advance(3500)
  const listed = text(await $.tool.call({ tool: 'mcp__parklist__list' }))
  expect(listed).toContain('changed outside the chat: waiting -> done')
})

test('the update result names items it finished and the list title it set', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  const titled = text(await $.tool.call({ tool: 'mcp__parklist__update', title: 'Demo', goal: 'ship it' }))
  expect(titled).toContain('List: "Demo", goal: ship it')
  await $.tool.call({ tool: 'mcp__parklist__add', items: [{ section: 'claude', title: 'Small step', criteria: ['done'] }] })
  const done = text(
    await $.tool.call({ tool: 'mcp__parklist__update', updates: [{ id: 'T1', status: 'done', check: [{ n: 1, state: 'pass', evidence: 'ok' }] }] }),
  )
  expect(done).toContain('T1 [claude/task done] Small step')
})

const COMPOSE = {
  model: 'm',
  promptModel: 'm',
  surfaces: ['terminal'],
  tools: [],
  outputStyle: null,
  traits: [],
} as const

type Composer = { prompt: { compose: (a: typeof COMPOSE) => Promise<{ sections: readonly { id: string; text: string }[] }> } }

async function protocol($: Composer) {
  const r = await $.prompt.compose(COMPOSE)
  return r.sections.find(x => x.id === 'todo:protocol')?.text ?? ''
}

test('waiting, external blockers and custom sections each have their place', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__parklist__add',
    items: [
      { section: 'waiting', title: 'make check on PR 1', who: 'Jenkins' },
      { section: 'external', title: 'VPN down', who: 'IT helpdesk' },
    ],
  })
  const [wait, vpn] = w.db().items
  expect([wait.kind, wait.status]).toEqual(['wait', 'waiting'])
  expect([vpn.kind, vpn.status]).toEqual(['blocker', 'blocked'])

  const refused = text(await $.tool.call({ tool: 'mcp__parklist__add', items: [{ section: 'followups', title: 'tell Bob' }] }))
  expect(refused).toContain('no section "followups"')

  const made = text(await $.tool.call({ tool: 'mcp__parklist__update', sections: [{ id: 'followups', title: 'Follow-ups' }] }))
  expect(made).toContain('followups ("Follow-ups")')
  expect(text(await $.tool.call({ tool: 'mcp__parklist__add', items: [{ section: 'followups', title: 'tell Bob' }] }))).toContain('Added: T3')
  expect(text(await $.tool.call({ tool: 'mcp__parklist__update', sections: [{ id: 'followups', remove: true }] }))).toContain('still holds T3')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /Waiting for/ }))?.text).toContain('Waiting for')
    expect((await ui.find({ type: 'Text', text: /Follow-ups/ }))?.text).toContain('Follow-ups')
    expect((await ui.find({ type: 'Text', text: /T2 VPN down/ }))?.props.color).toBe('error')
    expect((await ui.find({ type: 'Text', text: /T1 make check/ }))?.props.color).toBe('suggestion')
    await ui.unmount()
  }
})

test('guidance written in one chat reaches every chat, with its shared sections', async ($, on) => {
  const w = world(on)
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  expect(await protocol($)).not.toContain('guidance for the to-do list')

  const saved = text(await $.tool.call({ tool: 'mcp__parklist__guidance', add: ['Name the person on anything that waits on a human.'] }))
  expect(saved).toContain('G1: Name the person')
  expect(await protocol($)).toContain('G1: Name the person on anything that waits on a human.')

  // Another chat adds a rule and a shared section to the same file.
  const g = JSON.parse(w.files.get('/data/shared/guidance.json')!.text)
  g.rules.push({ id: 'G2', text: 'Keep review drafts in reviews.', added: '', from: 'other chat' })
  g.sections.push({ id: 'reviews', title: 'Review drafts' })
  g.nextId = 3
  w.files.set('/data/shared/guidance.json', { text: JSON.stringify(g), mtimeMs: 5000 })
  await w.clock.advance(3500)

  const now = await protocol($)
  expect(now).toContain('G2: Keep review drafts in reviews.')
  expect(now).toContain('reviews ("Review drafts")')
  expect(text(await $.tool.call({ tool: 'mcp__parklist__add', items: [{ section: 'reviews', title: 'PR 9 draft' }] }))).toContain('Added: T1')
  expect(text(await $.tool.call({ tool: 'mcp__parklist__update', sections: [{ id: 'reviews', title: 'Mine' }] }))).toContain('shared by all chats')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /Review drafts/ }))?.text).toContain('Review drafts')
  expect((await ui.find({ type: 'Text', text: /Your guidance \(all chats\)/ }))?.text).toContain('Your guidance')
  await ui.unmount()

  const reworded = text(await $.tool.call({ tool: 'mcp__parklist__guidance', replace: [{ id: 'G2', text: 'Review drafts go in reviews.' }] }))
  expect(reworded).toContain('G2: Review drafts go in reviews.')

  expect(text(await $.tool.call({ tool: 'mcp__parklist__guidance', remove: ['G1'] }))).not.toContain('G1:')
})

test('a file written before sections existed still loads', async ($, on) => {
  const w = world(on)
  w.files.set(FILE, {
    text: JSON.stringify({
      version: 1, session: 'S1', title: 'old', goal: '', cwd: '/w', nextId: 3, rev: 4, updated: '',
      items: [
        { id: 'T1', section: 'claude', kind: 'task', title: 'old task', status: 'doing', created: '', updated: '' },
        { id: 'T2', section: 'external', kind: 'blocker', title: 'old CI wait', status: 'waiting', created: '', updated: '' },
      ],
    }),
    mtimeMs: 7,
  })
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  const listed = text(await $.tool.call({ tool: 'mcp__parklist__list' }))
  expect(listed).toContain('T1 [claude/task doing] old task')
  expect(listed).toContain('T2 [external/blocker waiting] old CI wait')
  expect(text(await $.tool.call({ tool: 'mcp__parklist__update', updates: [{ id: 'T2', section: 'waiting' }] }))).toContain('T2 [waiting/wait waiting]')
})

test('a task held only by waits is grey; an approval or a stalled wait makes it red', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__parklist__add',
    items: [
      { section: 'waiting', title: 'CI run', who: 'Jenkins' },
      { section: 'claude', title: 'Merge after CI', criteria: ['merged'], blockedBy: ['T1'] },
      { section: 'user', kind: 'approval', title: 'OK the merge', body: 'merge it' },
    ],
  })
  const color = async (re: RegExp) => {
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const c = (await ui.find({ type: 'Text', text: re }))?.props.color
    await ui.unmount()
    return c
  }
  expect(await color(/T2 Merge after CI/)).toBe('inactive')
  const listed = text(await $.tool.call({ tool: 'mcp__parklist__list' }))
  expect(listed).toContain('waiting for T1')
  expect(listed).toContain('0 blocked')

  await $.tool.call({ tool: 'mcp__parklist__update', updates: [{ id: 'T2', addBlockedBy: ['T3'] }] })
  expect(await color(/T2 Merge after CI/)).toBe('error')

  await $.tool.call({ tool: 'mcp__parklist__update', updates: [{ id: 'T2', removeBlockedBy: ['T3'] }, { id: 'T1', status: 'blocked' }] })
  expect(await color(/T2 Merge after CI/)).toBe('error')
  expect(w.db().items[1].blockedBy).toEqual(['T1'])
})

test('a Claude task cannot wait on nothing, and Claude is stopped once from leaving one', async ($, on) => {
  const w = world(on)
  on('classic.Stop', () => ({}))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__parklist__add', items: [{ section: 'claude', title: 'Write the big refactor', criteria: ['done'] }] })

  const refused = text(await $.tool.call({ tool: 'mcp__parklist__update', updates: [{ id: 'T1', status: 'waiting' }] }))
  expect(refused).toContain('T1 not set waiting: it names nothing it waits for')
  expect(w.db().items[0].status).toBe('todo')

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /waits on nothing/ }))?.props.color).toBe('warning')
  await ui.unmount()

  const stop = await $.classic.Stop({ stop_hook_active: false })
  expect(stop.block).toContain('T1 Write the big refactor')
  expect((await $.classic.Stop({ stop_hook_active: true })).block).toBeUndefined()

  const asked = text(await $.tool.call({
    tool: 'mcp__parklist__add',
    items: [{ section: 'user', kind: 'approval', title: 'Spend ~3h on the refactor now?', body: '3 hours, touches 40 files', blocks: ['T1'] }],
  }))
  expect(asked).not.toContain('wait on nothing')
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()
  expect(text(await $.tool.call({ tool: 'mcp__parklist__update', updates: [{ id: 'T1', status: 'waiting' }] }))).not.toContain('Error')
})

test('a task queued after another is grey, red when the chain reaches a person, and a cycle is red', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__parklist__add',
    items: [
      { section: 'claude', title: 'Step one', status: 'doing', criteria: ['a'] },
      { section: 'claude', title: 'Step two', criteria: ['b'], blockedBy: ['T1'] },
      { section: 'claude', title: 'Loop A', criteria: ['c'], blockedBy: ['T4'] },
      { section: 'claude', title: 'Loop B', criteria: ['d'], blockedBy: ['T3'] },
    ],
  })
  const color = async (re: RegExp) => {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const c = (await ui.find({ type: 'Text', text: re }))?.props.color
    await ui.unmount()
    return c
  }
  expect(await color(/T2 Step two/)).toBe('inactive')
  expect(await color(/T3 Loop A/)).toBe('error')
  expect(await color(/T4 Loop B/)).toBe('error')

  await $.tool.call({ tool: 'mcp__parklist__add', items: [{ section: 'user', kind: 'approval', title: 'OK step one', body: 'x', blocks: ['T1'] }] })
  expect(await color(/T1 Step one/)).toBe('error')
  expect(await color(/T2 Step two/)).toBe('error')
})

test('a choice shows a few short options as buttons, and the pick reaches Claude', async ($, on) => {
  const w = world(on)
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  expect(await protocol($)).toContain('Fewer options are better')
  expect(await protocol($)).toContain('one question per item')

  const add = async (item: Record<string, unknown>) => text(await $.tool.call({ tool: 'mcp__parklist__add', items: [item] }))
  expect(await add({ section: 'user', title: 'Pick', options: ['A', 'B', 'C', 'D', 'E'] })).toContain('at most 4, and fewer is better')
  expect(await add({ section: 'user', title: 'Pick', options: ['Rebase onto main and force-push', 'Merge'] })).toContain('longer than 16 characters')
  expect(await add({ section: 'user', title: 'Pick', options: ['A'] })).toContain('at least 2 options')
  expect(await add({ section: 'claude', title: 'Pick', options: ['A', 'B'] })).toContain('options are for a choice in the user section')
  expect(await add({ section: 'user', kind: 'choice', title: 'Pick' })).toContain('a choice needs options')

  await add({ section: 'claude', title: 'Fix the flake', criteria: ['fixed'] })
  const added = await add({
    section: 'user',
    title: 'Which fix for the flake?',
    body: 'A: revert 1234. B: raise the timeout. C: skip the test.',
    options: ['A', 'B', 'C'],
    blocks: ['T1'],
  })
  expect(added).toContain('Added: T2')
  expect(added).toContain('awaiting a choice] Which fix for the flake? — options: A | B | C')
  expect([w.db().items[1].kind, w.db().items[1].options]).toEqual(['choice', ['A', 'B', 'C']])

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /T1 Fix the flake/ }))?.props.color).toBe('error')
  await ui.press({ key: 'row:T2' })
  expect((await ui.find({ type: 'Text', text: /Choose:/ }))?.text).toContain('Choose:')
  expect(await ui.find({ key: 'ok:T2' })).toBeUndefined()
  expect((await ui.find({ key: 'opt:T2:2' }))?.props.hotkey).toBe('c')
  expect((await ui.find({ key: 'compact' }))?.props.hotkey).toBeUndefined()
  await ui.press({ key: 'opt:T2:1' })
  await ui.unmount()
  expect([w.db().items[1].status, w.db().items[1].decision, w.db().items[1].choice]).toEqual(['done', 'chosen', 'B'])

  await w.clock.advance(2000)
  const told = w.prompts[0]?.text ?? ''
  expect(told).toContain('#T2 Which fix for the flake?: the person chose "B"')
  expect(told).toContain('T1 no longer blocked')

  const got = text(await $.tool.call({ tool: 'mcp__parklist__get', ids: ['T2'] }))
  expect(got).toContain('decision: chosen "B"')
  expect(got).toContain('options (buttons): A | B | C')

  await $.tool.call({ tool: 'mcp__parklist__update', updates: [{ id: 'T2', options: ['A', 'B'] }] })
  expect([w.db().items[1].status, w.db().items[1].choice]).toEqual(['todo', undefined])
  expect(text(await $.tool.call({ tool: 'mcp__parklist__get', ids: ['T2'] }))).toContain('options changed; asks again')
})

test('option hotkeys leave next, prev, discuss and copy alone', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/work/proj', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__parklist__add',
    items: [{ section: 'user', title: 'Rebase now?', body: 'Rebase PR 9 on main', options: ['Yes', 'No', 'Not now'] }],
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'row:T1' })
  const keys = await Promise.all([0, 1, 2].map(async k => (await ui.find({ key: `opt:T1:${k}` }))?.props.hotkey))
  expect(keys).toEqual(['e', 'o', 't'])
  expect((await ui.find({ key: 'next' }))?.props.hotkey).toBe('n')
  expect((await ui.find({ key: 'disc:T1' }))?.props.hotkey).toBe('d')
  await ui.unmount()
})
