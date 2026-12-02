import type { Guidance, Rule, SectionDef } from '../types'
import { badSectionId } from './db'

type Input = Record<string, unknown>

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const objs = (v: unknown): Input[] =>
  Array.isArray(v) ? (v.filter(x => x && typeof x === 'object') as Input[]) : []
const ruleId = (v: unknown) => String(v ?? '').trim().replace(/^#/, '').toUpperCase()

export function emptyGuidance(): Guidance {
  return { version: 1, rev: 0, updated: '', nextId: 1, rules: [], sections: [] }
}

export function normalizeGuidance(raw: unknown): Guidance {
  const g = emptyGuidance()
  if (!raw || typeof raw !== 'object') return g
  const r = raw as Input
  const rules = (Array.isArray(r.rules) ? (r.rules as Rule[]) : []).filter(
    x => x && typeof x.id === 'string' && typeof x.text === 'string',
  )
  const sections = (Array.isArray(r.sections) ? (r.sections as SectionDef[]) : []).filter(
    x => x && typeof x.id === 'string' && !badSectionId(x.id) && typeof x.title === 'string',
  )
  const top = Math.max(0, ...rules.map(x => Number(x.id.slice(1)) || 0))
  return {
    version: 1,
    rev: Number(r.rev) || 0,
    updated: str(r.updated) ?? '',
    nextId: Math.max(Number(r.nextId) || 1, top + 1),
    rules,
    sections,
  }
}

/** Applies a change to the guidance: add, replace and remove rules, and shared sections. */
export function applyGuidance(
  src: Guidance,
  input: Input,
  now: string,
  from: string,
): { g: Guidance; errors: string[]; changed: boolean } {
  const g: Guidance = JSON.parse(JSON.stringify(src))
  const errors: string[] = []
  const add = Array.isArray(input.add) ? input.add.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []
  for (const text of add) {
    g.rules.push({ id: `G${g.nextId++}`, text: text.trim(), added: now, from })
  }
  for (const r of objs(input.replace)) {
    const id = ruleId(r.id)
    const text = str(r.text)?.trim()
    const at = g.rules.findIndex(x => x.id === id)
    if (at < 0 || !text) {
      errors.push(`replace needs an existing id and text (got ${JSON.stringify(r.id)})`)
      continue
    }
    g.rules[at] = { ...g.rules[at]!, text, added: now, from }
  }
  const remove = Array.isArray(input.remove) ? input.remove.map(ruleId) : []
  for (const id of remove) {
    if (!g.rules.some(x => x.id === id)) errors.push(`no rule ${id}`)
  }
  g.rules = g.rules.filter(x => !remove.includes(x.id))
  for (const s of objs(input.sections)) {
    const id = str(s.id)?.trim().toLowerCase() ?? ''
    const bad = badSectionId(id)
    if (bad) {
      errors.push(bad)
      continue
    }
    const at = g.sections.findIndex(x => x.id === id)
    if (s.remove === true) {
      if (at < 0) errors.push(`no shared section ${id}`)
      else g.sections.splice(at, 1)
      continue
    }
    const title = str(s.title)?.trim()
    const description = str(s.description)
    if (at < 0) {
      if (!title) {
        errors.push(`new shared section ${id} needs a title`)
        continue
      }
      g.sections.push({ id, title, ...(description ? { description } : {}) })
    } else {
      const cur = g.sections[at]!
      const keep = description === undefined ? cur.description : description || undefined
      g.sections[at] = { id, title: title || cur.title, ...(keep ? { description: keep } : {}) }
    }
  }
  const changed = JSON.stringify(g.rules) !== JSON.stringify(src.rules) || JSON.stringify(g.sections) !== JSON.stringify(src.sections)
  if (changed) {
    g.rev = src.rev + 1
    g.updated = now
  }
  return { g, errors, changed }
}

/** The guidance as the model reads it, in every chat's system prompt and in tool results. */
export function guidanceText(g: Guidance): string {
  if (!g.rules.length && !g.sections.length) return ''
  const out = [
    "## The person's guidance for the to-do list",
    'Shared by all of their chats, so every list looks and works the same; change it with mcp__parklist__guidance. Follow it:',
    ...g.rules.map(r => `- ${r.id}: ${r.text}`),
  ]
  if (g.sections.length) {
    out.push(
      'Sections every chat has (use them where they fit): ' +
        g.sections.map(s => `${s.id} ("${s.title}"${s.description ? `: ${s.description}` : ''})`).join('; '),
    )
  }
  return out.join('\n')
}
