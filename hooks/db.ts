import type {
  Actor,
  CheckState,
  Criterion,
  Db,
  Item,
  Kind,
  Ref,
  Section,
  SectionDef,
  Status,
} from '../types'

export const BUILTIN: readonly Section[] = ['claude', 'user', 'waiting', 'external']
export const BUILTIN_TITLE: Record<string, string> = {
  claude: 'Claude',
  user: 'You',
  waiting: 'Waiting for',
  external: 'External blockers',
}
export const KINDS: readonly Kind[] = ['task', 'approval', 'choice', 'action', 'wait', 'blocker', 'note']
export const MAX_OPTIONS = 4
export const MAX_OPTION_LEN = 16
export const STATUSES: readonly Status[] = ['todo', 'doing', 'waiting', 'blocked', 'done', 'dropped']
export const CHECKS: readonly CheckState[] = ['todo', 'pass', 'fail']
const LOG_KEEP = 40
const SLUG = /^[a-z][a-z0-9-]{0,31}$/

const DEFAULT_KIND: Record<string, Kind> = { claude: 'task', user: 'approval', waiting: 'wait', external: 'blocker' }
const DEFAULT_STATUS: Record<string, Status> = { claude: 'todo', user: 'todo', waiting: 'waiting', external: 'blocked' }
const kindFor = (section: Section): Kind => DEFAULT_KIND[section] ?? 'note'
const statusFor = (section: Section): Status => DEFAULT_STATUS[section] ?? 'todo'

type Input = Record<string, unknown>

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const oneOf = <T>(list: readonly T[], v: unknown): T | undefined =>
  list.includes(v as T) ? (v as T) : undefined
const strs = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined
const ids = (v: unknown): string[] | undefined =>
  strs(v)?.map(id => id.trim().replace(/^#/, '').toUpperCase())

/** An item the person answers with a button: OK, or one of a choice's options. */
export const asks = (i: Item) => i.section === 'user' && (i.kind === 'approval' || i.kind === 'choice')

/** Checks a choice's options; few and short, so they fit on buttons. */
export function optionsOf(v: unknown): { list?: string[]; error?: string } {
  if (v === undefined) return {}
  if (!Array.isArray(v) || v.some(x => typeof x !== 'string')) return { error: 'options must be a list of short labels' }
  const list = (v as string[]).map(x => x.trim())
  if (list.some(x => x === '')) return { error: 'an option is empty' }
  if (list.length < 2) return { error: 'a choice needs at least 2 options' }
  if (list.length > MAX_OPTIONS) {
    return {
      error: `${list.length} options: at most ${MAX_OPTIONS}, and fewer is better. Offer only the real alternatives, ` +
        'or split separate questions into separate items',
    }
  }
  const long = list.filter(x => x.length > MAX_OPTION_LEN)
  if (long.length) {
    return {
      error: `option ${long.map(x => JSON.stringify(x)).join(', ')} longer than ${MAX_OPTION_LEN} characters: ` +
        'keep the button short (A / B / C works) and say what each means in body',
    }
  }
  const seen = new Set<string>()
  for (const x of list) {
    if (seen.has(x.toLowerCase())) return { error: `option ${JSON.stringify(x)} given twice` }
    seen.add(x.toLowerCase())
  }
  return { list }
}

/** The custom sections a chat draws: those every chat shares first, then its own. */
export function customSections(db: Db, shared: readonly SectionDef[] = []): SectionDef[] {
  const out = [...shared]
  for (const s of db.sections) if (!out.some(o => o.id === s.id)) out.push(s)
  return out
}

export function sectionIds(db: Db, shared: readonly SectionDef[] = []): string[] {
  return [...BUILTIN, ...customSections(db, shared).map(s => s.id)]
}

function sectionOf(db: Db, v: unknown, shared: readonly SectionDef[]): Section | undefined {
  const id = str(v)?.trim().toLowerCase()
  return id && sectionIds(db, shared).includes(id) ? id : undefined
}

const known = (db: Db, shared: readonly SectionDef[]) => sectionIds(db, shared).join(', ')

/** Checks a section id a person or a chat gives; undefined when it is fine. */
export function badSectionId(id: string): string | undefined {
  if (!SLUG.test(id)) return `section id ${JSON.stringify(id)}: lowercase letters, digits and -, starting with a letter`
  if (BUILTIN.includes(id)) return `section ${id} is a standard section and cannot be changed`
  return undefined
}

export function emptyDb(session: string, cwd: string, now: string): Db {
  const base = cwd.replace(/\/+$/, '').split('/').pop() || cwd
  return { version: 1, session, title: base, goal: '', cwd, nextId: 1, rev: 0, updated: now, sections: [], items: [] }
}

/** Accepts a parsed file of any age; anything unusable becomes empty. */
export function normalize(raw: unknown, session: string, cwd: string, now: string): Db {
  const db = emptyDb(session, cwd, now)
  if (!raw || typeof raw !== 'object') return db
  const r = raw as Input
  const sections: SectionDef[] = Array.isArray(r.sections)
    ? (r.sections as SectionDef[]).filter(
        s => s && typeof s.id === 'string' && SLUG.test(s.id) && !BUILTIN.includes(s.id) && typeof s.title === 'string',
      )
    : []
  const items = Array.isArray(r.items)
    ? (r.items as Item[]).filter(i => i && typeof i.id === 'string' && typeof i.title === 'string')
    : []
  const top = Math.max(0, ...items.map(i => Number(i.id.slice(1)) || 0))
  return {
    ...db,
    title: str(r.title) ?? db.title,
    goal: str(r.goal) ?? '',
    cwd: str(r.cwd) ?? cwd,
    nextId: Math.max(Number(r.nextId) || 1, top + 1),
    rev: Number(r.rev) || 0,
    updated: str(r.updated) ?? now,
    sections,
    items: items.map(i => {
      const section = typeof i.section === 'string' && (BUILTIN.includes(i.section) || SLUG.test(i.section)) ? i.section : 'claude'
      return {
        ...i,
        section,
        kind: oneOf(KINDS, i.kind) ?? kindFor(section),
        status: oneOf(STATUSES, i.status) ?? 'todo',
      }
    }),
  }
}

export const isOpen = (i: Item) => i.status !== 'done' && i.status !== 'dropped'

export function find(items: readonly Item[], id: string): Item | undefined {
  return items.find(i => i.id === id)
}

export function openBlockers(item: Item, items: readonly Item[]): Item[] {
  return (item.blockedBy ?? [])
    .map(id => find(items, id))
    .filter((b): b is Item => b !== undefined && isOpen(b))
}

function stopped(item: Item, items: readonly Item[]): boolean {
  return isOpen(item) && (item.status === 'blocked' || openBlockers(item, items).length > 0)
}

// A blocker that needs nobody: a wait on its way, or a Claude task that is not
// itself red. A cycle of tasks waiting on each other is red.
function onItsWay(b: Item, items: readonly Item[], seen: ReadonlySet<string>): boolean {
  if (b.section === 'waiting') return !stopped(b, items)
  if (b.section === 'claude') return !red(b, items, seen)
  return false
}

function held(item: Item, items: readonly Item[], seen: ReadonlySet<string>): boolean {
  if (!isOpen(item) || item.section === 'external' || seen.has(item.id)) return false
  const by = openBlockers(item, items)
  const next = new Set(seen).add(item.id)
  return by.length > 0 && by.every(b => onItsWay(b, items, next))
}

function red(item: Item, items: readonly Item[], seen: ReadonlySet<string>): boolean {
  return stopped(item, items) && !held(item, items, seen)
}

/** Held up only by things on their way (healthy waits, or Claude tasks it comes after): drawn grey. */
export function isHeld(item: Item, items: readonly Item[]): boolean {
  return held(item, items, new Set())
}

/** Blocked, as the pane draws it in red: said so, or waiting on something a person has to act on. */
export function isBlocked(item: Item, items: readonly Item[]): boolean {
  return red(item, items, new Set())
}

/**
 * Claude tasks that name nothing they wait for: open, nothing open in blockedBy,
 * no open subtasks. With `andDoing`, the doing ones too (what is left
 * unexplained when Claude stops).
 */
export function waitingOnNothing(items: readonly Item[], andDoing = false): Item[] {
  return items.filter(
    i =>
      isOpen(i) && i.section === 'claude' && (andDoing || i.status !== 'doing') &&
      openBlockers(i, items).length === 0 &&
      !items.some(k => k.parent === i.id && isOpen(k)),
  )
}

export function blocks(item: Item, items: readonly Item[]): Item[] {
  return items.filter(o => isOpen(o) && (o.blockedBy ?? []).includes(item.id))
}

export function criteriaCount(item: Item): { pass: number; fail: number; total: number } {
  const list = item.criteria ?? []
  return {
    pass: list.filter(c => c.state === 'pass').length,
    fail: list.filter(c => c.state === 'fail').length,
    total: list.length,
  }
}

export function ago(iso: string | undefined, nowMs: number): string {
  if (!iso) return ''
  const s = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.round(s / 60)}m`
  if (s < 86400) return `${Math.round(s / 3600)}h`
  return `${Math.round(s / 86400)}d`
}

export function refOf(v: unknown): Ref | undefined {
  if (typeof v === 'string') {
    const s = v.trim()
    if (s === '') return undefined
    if (/^https?:\/\//.test(s)) return { label: shortUrl(s), url: s }
    return { label: s, path: s }
  }
  if (v && typeof v === 'object') {
    const r = v as Input
    const url = str(r.url)
    const path = str(r.path)
    const label = str(r.label) ?? (url ? shortUrl(url) : path)
    if (!label) return undefined
    const ref: Ref = { label }
    if (url) ref.url = url
    if (path) ref.path = path
    return ref
  }
  return undefined
}

function shortUrl(url: string): string {
  const gh = url.match(/github\.com\/([^/]+\/[^/]+)\/(pull|issues)\/(\d+)/)
  if (gh) return `${gh[1]}#${gh[3]}`
  const tr = url.match(/tracker\.ceph\.com\/issues\/(\d+)/)
  if (tr) return `tracker ${tr[1]}`
  return url.replace(/^https?:\/\//, '').slice(0, 60)
}

const statusWord = (i: Item, items: readonly Item[]): string => {
  if (asks(i) && isOpen(i)) {
    return i.decision === 'discuss' ? 'discussing' : i.kind === 'choice' ? 'awaiting a choice' : 'awaiting OK'
  }
  if (isHeld(i, items)) return `${i.status}, held by waits`
  if (isBlocked(i, items) && i.status !== 'blocked') return `${i.status}, blocked`
  return i.status
}

/** One line per item, for the model's overview. */
export function line(i: Item, items: readonly Item[]): string {
  const c = criteriaCount(i)
  const parts = [`${i.id} [${i.section}/${i.kind} ${statusWord(i, items)}] ${i.title}`]
  if (c.total) parts.push(`criteria ${c.pass}/${c.total}${c.fail ? ` (${c.fail} fail)` : ''}`)
  if (i.choice) parts.push(`chose "${i.choice}"`)
  else if (i.options?.length && isOpen(i)) parts.push(`options: ${i.options.join(' | ')}`)
  const by = openBlockers(i, items)
  if (by.length) parts.push(`${isHeld(i, items) ? 'waiting for' : 'blocked by'} ${by.map(b => b.id).join(',')}`)
  if (i.who) parts.push(`who: ${i.who}`)
  if (i.parent) parts.push(`under ${i.parent}`)
  if (i.progress && isOpen(i)) parts.push(`now: ${i.progress}`)
  return parts.join(' — ')
}

const MARK: Record<CheckState, string> = { pass: '[x]', fail: '[FAIL]', todo: '[ ]' }

/** Everything about one item, for the model. */
export function describe(i: Item, items: readonly Item[]): string {
  const out = [line(i, items)]
  if (i.detail) out.push(`detail: ${i.detail}`)
  if (i.body) out.push(`body (${i.kind === 'choice' ? 'the question and what each option means' : 'what is being approved'}):\n${i.body}`)
  if (i.options?.length) out.push(`options (buttons): ${i.options.join(' | ')}`)
  if (i.why) out.push(`why: ${i.why}`)
  if (i.decision) out.push(`decision: ${i.decision}${i.choice ? ` "${i.choice}"` : ''}`)
  if (i.criteria?.length) {
    out.push('criteria:')
    i.criteria.forEach((c, n) =>
      out.push(`  ${n + 1}. ${MARK[c.state]} ${c.text}${c.evidence ? ` — evidence: ${c.evidence}` : ''}`),
    )
  }
  if (i.refs?.length) {
    out.push('refs: ' + i.refs.map(r => `${r.label}${r.url && r.url !== r.label ? ` <${r.url}>` : ''}${r.path && r.path !== r.label ? ` (${r.path})` : ''}`).join('; '))
  }
  const by = openBlockers(i, items)
  if (by.length) out.push('waits on: ' + by.map(b => `${b.id} ${b.title}`).join('; '))
  const holds = blocks(i, items)
  if (holds.length) out.push('holds up: ' + holds.map(b => `${b.id} ${b.title}`).join('; '))
  const kids = items.filter(o => o.parent === i.id)
  if (kids.length) out.push('subtasks: ' + kids.map(k => `${k.id} ${k.status}`).join(', '))
  if (i.log?.length) {
    out.push('log (newest last):')
    for (const l of i.log.slice(-10)) out.push(`  ${l.at.slice(5, 16).replace('T', ' ')} ${l.by}: ${l.text}`)
  }
  out.push(`created ${i.created}, updated ${i.updated}`)
  return out.join('\n')
}

const RANK: Record<Status, number> = { doing: 0, blocked: 1, waiting: 2, todo: 3, done: 4, dropped: 5 }

export function sorted(items: readonly Item[]): Item[] {
  return [...items].sort(
    (a, b) => RANK[a.status] - RANK[b.status] || Number(a.id.slice(1)) - Number(b.id.slice(1)),
  )
}

export function counts(db: Db) {
  const open = db.items.filter(isOpen)
  return {
    doing: open.filter(i => i.section === 'claude' && i.status === 'doing').length,
    claude: open.filter(i => i.section === 'claude').length,
    user: open.filter(i => i.section === 'user' && i.decision !== 'discuss').length,
    discussing: open.filter(i => i.section === 'user' && i.decision === 'discuss').length,
    waiting: open.filter(i => i.section === 'waiting').length,
    external: open.filter(i => i.section === 'external').length,
    custom: open.filter(i => !BUILTIN.includes(i.section)).length,
    blocked: open.filter(i => isBlocked(i, db.items)).length,
    held: open.filter(i => isHeld(i, db.items)).length,
    idle: waitingOnNothing(db.items).length,
    done: db.items.length - open.length,
  }
}

export function overview(
  db: Db,
  opts: { section?: Section; includeDone?: boolean; path?: string; shared?: readonly SectionDef[] },
): string {
  const shared = opts.shared ?? []
  const n = counts(db)
  const head = [
    `To-do "${db.title}"${db.goal ? ` — goal: ${db.goal}` : ''}`,
    `${n.claude} claude (${n.doing} doing), ${n.user} waiting on the person, ${n.waiting} waiting for, ` +
      `${n.external} external blockers to chase, ${n.custom} in custom sections, ${n.blocked} blocked, ` +
      `${n.held} held only by waits, ` +
      `${n.done} done/dropped` + (opts.path ? ` — file ${opts.path}` : ''),
  ]
  const customs = customSections(db, shared)
  if (customs.length) {
    head.push(
      'custom sections: ' +
        customs
          .map(s => `${s.id} ("${s.title}"${s.description ? `: ${s.description}` : ''}${shared.some(x => x.id === s.id) ? ', shared by all chats' : ''})`)
          .join('; '),
    )
  }
  const shown = sorted(db.items).filter(
    i => (opts.includeDone || isOpen(i)) && (!opts.section || i.section === opts.section),
  )
  const order = [...sectionIds(db, shared), ...new Set(shown.map(i => i.section))].filter((s, k, all) => all.indexOf(s) === k)
  const body = order.filter(s => !opts.section || s === opts.section).flatMap(s => {
    const mine = shown.filter(i => i.section === s)
    return mine.length ? [`${s}:`, ...mine.map(i => '  ' + line(i, db.items))] : []
  })
  return [...head, ...(body.length ? body : ['(no items)'])].join('\n')
}

function stamp(i: Item, now: string, by: Actor, text: string) {
  i.log = [...(i.log ?? []), { at: now, by, text }].slice(-LOG_KEEP)
}

function clone(db: Db): Db {
  return JSON.parse(JSON.stringify(db)) as Db
}

function criteriaOf(v: unknown): Criterion[] | undefined {
  return strs(v)?.filter(t => t.trim() !== '').map(text => ({ text, state: 'todo' as const }))
}

export type Outcome = { db: Db; touched: string[]; warnings: string[]; errors: string[] }

export function addItems(src: Db, inputs: readonly Input[], now: string, shared: readonly SectionDef[] = []): Outcome {
  const db = clone(src)
  const out: Outcome = { db, touched: [], warnings: [], errors: [] }
  const pending: { item: Item; blocks: string[] }[] = []
  for (const input of inputs) {
    const section = sectionOf(db, input.section, shared)
    const title = str(input.title)?.trim()
    if (!section || !title) {
      out.errors.push(
        `item ${JSON.stringify(input.title ?? '?')}: needs title and a section (${known(db, shared)})` +
          (input.section && !section ? `; no section "${String(input.section)}" (add it first with update sections)` : ''),
      )
      continue
    }
    const opts = optionsOf(input.options)
    let kind = oneOf(KINDS, input.kind) ?? kindFor(section)
    if (opts.list && kind === 'approval') kind = 'choice'
    const wrong =
      opts.error ??
      (opts.list && section !== 'user' ? 'options are for a choice in the user section' : undefined) ??
      (opts.list && kind !== 'choice' ? `options are for kind choice, not ${kind}` : undefined) ??
      (kind === 'choice' && !opts.list ? `a choice needs options: 2 to ${MAX_OPTIONS} short labels` : undefined)
    if (wrong) {
      out.errors.push(`item ${JSON.stringify(title)} not added: ${wrong}`)
      continue
    }
    const item: Item = {
      id: `T${db.nextId++}`,
      section,
      kind,
      title,
      status: oneOf(STATUSES, input.status) ?? statusFor(section),
      created: now,
      updated: now,
    }
    for (const f of ['detail', 'body', 'why', 'who', 'progress'] as const) {
      const v = str(input[f])
      if (v) item[f] = v
    }
    if (opts.list) item.options = opts.list
    const parent = ids([input.parent])?.[0]
    if (parent) item.parent = parent
    const crit = criteriaOf(input.criteria)
    if (crit?.length) item.criteria = crit
    const refs = Array.isArray(input.refs) ? input.refs.map(refOf).filter((r): r is Ref => !!r) : []
    if (refs.length) item.refs = refs
    const by = ids(input.blockedBy)
    if (by?.length) item.blockedBy = by
    if (section === 'claude' && (item.status === 'waiting' || item.status === 'blocked') && !item.blockedBy?.length) {
      out.warnings.push(
        `${item.id} added as todo, not ${item.status}: a task that waits must name what it waits for in blockedBy ` +
          `(the task it comes after, a wait, an external blocker, or an approval if it is too long to do now)`,
      )
      item.status = 'todo'
    }
    stamp(item, now, 'claude', 'added')
    pending.push({ item, blocks: ids(input.blocks) ?? [] })
    db.items.push(item)
    out.touched.push(item.id)
  }
  for (const { item, blocks: held } of pending) {
    for (const id of [...(item.blockedBy ?? []), ...(item.parent ? [item.parent] : [])]) {
      if (!find(db.items, id)) out.warnings.push(`${item.id}: no item ${id}`)
    }
    for (const id of held) {
      const t = find(db.items, id)
      if (!t) {
        out.warnings.push(`${item.id} blocks ${id}: no such item`)
        continue
      }
      t.blockedBy = [...new Set([...(t.blockedBy ?? []), item.id])]
      t.updated = now
      stamp(t, now, 'claude', `waits on ${item.id}`)
    }
    out.warnings.push(...lint(item, db.items))
  }
  return finish(src, out, now)
}

function lint(i: Item, items: readonly Item[]): string[] {
  const w: string[] = []
  if (!isOpen(i)) return w
  if (i.section === 'claude' && !i.criteria?.length) {
    w.push(`${i.id} has no success criteria: add some (addCriteria) so done can be checked`)
  }
  if (i.section === 'user' && i.kind === 'approval' && !i.body) {
    w.push(`${i.id} is an approval with no body: put the exact text or action being approved in body`)
  }
  if (i.kind === 'choice' && !i.body) {
    w.push(`${i.id} is a choice with no body: put the question and what each option means in body`)
  }
  if (i.kind === 'choice' && !i.options?.length) {
    w.push(`${i.id} is a choice with no options: give it 2 to ${MAX_OPTIONS} short labels in options`)
  }
  if (i.section === 'external' && !i.who) w.push(`${i.id}: set who (the person who can chase it up, or the system that is down)`)
  if (i.section === 'claude' && i.status === 'doing') {
    const by = openBlockers(i, items)
    if (by.length) w.push(`${i.id} is doing but waits on open ${by.map(b => b.id).join(', ')}`)
    const others = items.filter(o => o !== i && o.section === 'claude' && o.status === 'doing')
    if (others.length) w.push(`also doing: ${others.map(o => o.id).join(', ')} (keep one doing at a time)`)
  }
  return w
}

// An answered approval or choice that changed is put to the person again.
function askAgain(i: Item, notes: string[], what: string) {
  if (!i.decision) return
  delete i.decision
  delete i.choice
  if (!isOpen(i)) i.status = 'todo'
  notes.push(`${what}; asks again`)
}

function finish(src: Db, out: Outcome, now: string): Outcome {
  const same =
    out.db.title === src.title && out.db.goal === src.goal &&
    JSON.stringify(out.db.sections) === JSON.stringify(src.sections)
  if (out.touched.length || !same) {
    out.db.rev = src.rev + 1
    out.db.updated = now
  }
  return out
}

/** Adds, renames and removes custom sections; a section still holding items stays. */
function applySections(db: Db, inputs: readonly Input[], out: Outcome, shared: readonly SectionDef[]) {
  for (const s of inputs) {
    const id = str(s.id)?.trim().toLowerCase() ?? ''
    const bad = badSectionId(id)
    if (bad) {
      out.errors.push(bad)
      continue
    }
    if (shared.some(x => x.id === id)) {
      out.errors.push(`section ${id} is shared by all chats: change it with mcp__parklist__guidance`)
      continue
    }
    const at = db.sections.findIndex(x => x.id === id)
    if (s.remove === true) {
      const held = db.items.filter(i => i.section === id)
      if (at < 0) out.errors.push(`no custom section ${id}`)
      else if (held.length) out.errors.push(`section ${id} still holds ${held.map(i => i.id).join(', ')}: move or remove them first`)
      else db.sections.splice(at, 1)
      continue
    }
    const title = str(s.title)?.trim()
    const description = str(s.description)
    if (at < 0) {
      if (!title) {
        out.errors.push(`new section ${id} needs a title`)
        continue
      }
      db.sections.push({ id, title, ...(description ? { description } : {}) })
    } else {
      const cur = db.sections[at]!
      const keep = description === undefined ? cur.description : description || undefined
      db.sections[at] = { id, title: title || cur.title, ...(keep ? { description: keep } : {}) }
    }
  }
}

export function updateItems(
  src: Db,
  inputs: readonly Input[],
  top: Input,
  now: string,
  shared: readonly SectionDef[] = [],
): Outcome {
  const db = clone(src)
  const out: Outcome = { db, touched: [], warnings: [], errors: [] }
  const title = str(top.title)
  const goal = str(top.goal)
  if (title !== undefined) db.title = title
  if (goal !== undefined) db.goal = goal
  if (Array.isArray(top.sections)) {
    applySections(db, (top.sections as unknown[]).filter((x): x is Input => !!x && typeof x === 'object'), out, shared)
  }
  for (const input of inputs) {
    const id = ids([input.id])?.[0]
    const i = id ? find(db.items, id) : undefined
    if (!id || !i) {
      out.errors.push(`no item ${String(input.id)}`)
      continue
    }
    if (input.remove === true) {
      db.items = db.items.filter(o => o.id !== id)
      for (const o of db.items) {
        if (o.blockedBy?.includes(id)) o.blockedBy = o.blockedBy.filter(b => b !== id)
      }
      out.touched.push(id)
      continue
    }
    const notes: string[] = []
    const before = i.status
    for (const f of ['title', 'detail', 'why', 'who', 'progress'] as const) {
      const v = str(input[f])
      if (v === undefined) continue
      if (v === '') delete i[f]
      else i[f] = v
    }
    const body = str(input.body)
    if (body !== undefined && body !== i.body) {
      i.body = body || undefined
      if (asks(i)) askAgain(i, notes, 'revised')
    }
    if (input.section !== undefined) {
      const section = sectionOf(db, input.section, shared)
      if (!section) {
        out.errors.push(`${id}: no section "${String(input.section)}" (${known(db, shared)})`)
      } else if (section !== i.section) {
        notes.push(`moved from ${i.section} to ${section}`)
        i.section = section
        if (input.kind === undefined) i.kind = kindFor(section)
      }
    }
    const kind = oneOf(KINDS, input.kind)
    if (kind) i.kind = kind
    if (input.options !== undefined) {
      const opts = optionsOf(input.options)
      const wrong = opts.error ?? (i.section !== 'user' ? 'options are for a choice in the user section' : undefined)
      if (wrong) {
        out.errors.push(`${id}: options not changed: ${wrong}`)
      } else if (JSON.stringify(opts.list) !== JSON.stringify(i.options)) {
        i.options = opts.list
        i.kind = 'choice'
        notes.push(`options: ${opts.list?.join(' | ')}`)
        askAgain(i, notes, 'options changed')
      }
    }
    if (i.kind !== 'choice') {
      delete i.options
      delete i.choice
    }
    if (input.parent !== undefined) {
      const p = ids([input.parent])?.[0]
      if (p) i.parent = p
      else delete i.parent
    }
    const by = ids(input.blockedBy)
    if (by) i.blockedBy = by
    const add = ids(input.addBlockedBy) ?? []
    const drop = ids(input.removeBlockedBy) ?? []
    if (add.length || drop.length) {
      i.blockedBy = [...new Set([...(i.blockedBy ?? []), ...add])].filter(b => !drop.includes(b))
    }
    for (const b of [...(by ?? []), ...add]) {
      if (!find(db.items, b)) out.warnings.push(`${id}: no item ${b}`)
    }
    if (i.blockedBy && !i.blockedBy.length) delete i.blockedBy
    const crit = criteriaOf(input.criteria)
    if (crit) i.criteria = crit
    const more = criteriaOf(input.addCriteria)
    if (more?.length) i.criteria = [...(i.criteria ?? []), ...more]
    if (Array.isArray(input.check)) {
      for (const raw of input.check as Input[]) {
        const n = Number(raw?.n)
        const c = i.criteria?.[n - 1]
        const state = oneOf(CHECKS, raw?.state)
        if (!c || !state) {
          out.errors.push(`${id}: check needs n (1..${i.criteria?.length ?? 0}) and state (pass, fail, todo)`)
          continue
        }
        c.state = state
        const ev = str(raw.evidence)
        if (ev) c.evidence = ev
        if (state === 'pass' && !c.evidence) out.warnings.push(`${id} criterion ${n} passed with no evidence`)
        notes.push(`criterion ${n} ${state}${ev ? `: ${ev}` : ''}`)
      }
    }
    const refs = Array.isArray(input.refs) ? input.refs.map(refOf).filter((r): r is Ref => !!r) : undefined
    if (refs) i.refs = refs
    const addRefs = Array.isArray(input.addRefs) ? input.addRefs.map(refOf).filter((r): r is Ref => !!r) : []
    if (addRefs.length) i.refs = [...(i.refs ?? []), ...addRefs]
    const status = oneOf(STATUSES, input.status)
    if (status) {
      const c = criteriaCount(i)
      const unmet = (i.criteria ?? []).map((cr, n) => ({ cr, n: n + 1 })).filter(x => x.cr.state !== 'pass')
      const note = str(input.note)
      if ((status === 'waiting' || status === 'blocked') && i.section === 'claude' && openBlockers(i, db.items).length === 0) {
        out.errors.push(
          `${id} not set ${status}: it names nothing it waits for. Put the item it waits on in blockedBy: the task ` +
            `it comes after, a waiting item, an external blocker, or, if it is too long or too big to do now, a user ` +
            `approval asking the person whether to spend that time. Otherwise do it now, or drop it with a reason.`,
        )
      } else if (status === 'done' && i.section === 'claude' && unmet.length && input.force !== true) {
        out.errors.push(
          `${id} not marked done: criteria ${unmet.map(x => `${x.n} (${x.cr.text})`).join(', ')} not pass. ` +
            `Check them with evidence first, or pass force: true with a note saying why it is done anyway.`,
        )
      } else if (status === 'done' && input.force === true && unmet.length && !note) {
        out.errors.push(`${id}: force needs a note saying why it is done with ${unmet.length} criteria unmet`)
      } else {
        i.status = status
        if (status === 'done' && i.section === 'claude' && c.total === 0) {
          out.warnings.push(`${id} done with no success criteria`)
        }
        if (status === 'done' && unmet.length) notes.push(`done with ${unmet.length} criteria unmet (forced)`)
        if (asks(i) && status === 'todo') {
          delete i.decision
          delete i.choice
        }
      }
    }
    if (i.status !== before) notes.push(`${before} -> ${i.status}`)
    if (!isOpen(i)) delete i.progress
    const note = str(input.note)
    if (note) notes.push(note)
    if (notes.length || Object.keys(input).length > 1) {
      i.updated = now
      if (notes.length) stamp(i, now, 'claude', notes.join('; '))
      out.touched.push(id)
    }
    out.warnings.push(...lint(i, db.items))
  }
  return finish(src, out, now)
}

export type UserAct = 'approve' | 'choose' | 'discuss' | 'done' | 'resolve' | 'reopen'

/** What the person did in the pane, recorded for Claude to hear of. */
export function userAct(src: Db, id: string, act: UserAct, now: string, text = ''): Db {
  const db = clone(src)
  const i = find(db.items, id)
  if (!i) return src
  let note = ''
  if (act === 'approve') {
    i.decision = 'approved'
    i.status = 'done'
    note = 'approved (OK)'
  } else if (act === 'choose') {
    if (!i.options?.includes(text)) return src
    i.decision = 'chosen'
    i.choice = text
    i.status = 'done'
    note = `chose "${text}"`
  } else if (act === 'discuss') {
    if (asks(i) && isOpen(i)) i.decision = 'discuss'
    note = `wants to discuss: ${text}`
  } else if (act === 'done') {
    i.status = 'done'
    note = i.section === 'waiting' ? 'says it has arrived' : 'marked it done'
  } else if (act === 'resolve') {
    i.status = 'done'
    note = 'says this blocker is resolved'
  } else {
    i.status = statusFor(i.section)
    delete i.decision
    delete i.choice
    note = 'reopened it'
  }
  stamp(i, now, 'user', note)
  i.updated = now
  i.unseen = [i.unseen, `the person ${note}`].filter(Boolean).join('; ')
  db.rev = src.rev + 1
  db.updated = now
  return db
}

/** The changes Claude has not heard of, and the db with them marked heard. */
export function takeUnseen(src: Db): { db: Db; notes: string[] } {
  const marked = src.items.filter(i => i.unseen)
  if (!marked.length) return { db: src, notes: [] }
  const db = clone(src)
  const notes = marked.map(i => {
    const freed = isOpen(i)
      ? []
      : db.items.filter(
          o => isOpen(o) && (o.blockedBy ?? []).includes(i.id) && openBlockers(o, db.items).length === 0,
        )
    const unblocks = freed.length ? ` (${freed.map(f => f.id).join(', ')} no longer blocked)` : ''
    return `#${i.id} ${i.title}: ${i.unseen}${unblocks}`
  })
  for (const i of db.items) {
    delete i.unseen
    delete i.wake
  }
  return { db, notes }
}

/** Marks what an outside writer changed since `old`, for Claude to hear of. */
export function markExternal(old: Db | null, fresh: Db): { db: Db; wake: string[] } {
  if (!old) return { db: fresh, wake: [] }
  const db = clone(fresh)
  const wake: string[] = []
  for (const i of db.items) {
    const was = find(old.items, i.id)
    if (i.unseen && (!was || was.unseen !== i.unseen) && i.wake) wake.push(i.id)
    if (!was || was.status === i.status || i.unseen) continue
    i.unseen = `changed outside the chat: ${was.status} -> ${i.status}`
    if (i.wake) wake.push(i.id)
  }
  return { db, wake }
}
