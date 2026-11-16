/**
 * The course's modules, written as `[[module]]` tables in canvas.toml.
 *
 * A module lists what it holds in order: a path for anything written to the folder, a header for a
 * text header, a link for an external address, and Canvas's own id for anything that has no file
 * (a classic quiz, an uploaded file). A push rebuilds each module from this list and drops whatever
 * it does not name, so an item left out here would be removed from the module there. The ones that
 * cannot be named at all are reported, never skipped quietly.
 *
 * Pure: no network, no disk.
 */
import type { RepoNote } from './markdownRepo'

export const tomlString = (s: string): string => JSON.stringify(s).replace(/\u007f/g, '\\u007f')

export interface ModuleItemIn {
  id?: number
  type: string
  title?: string | null
  content_id?: number | null
  page_url?: string | null
  external_url?: string | null
  indent?: number | null
}

export interface ModuleIn {
  name: string
  items: ModuleItemIn[]
}

/** Where each kind of object was written, by the id Canvas uses for it. Null when it was not written. */
export interface Targets {
  page(slug: string): string | null
  assignment(id: number): string | null
  discussion(id: number): string | null
  quiz(id: number): string | null
  file(id: number): string | null
}

export interface ModulesResult {
  toml: string
  notes: RepoNote[]
  /** Module item id to the path it leads to, so links to a module item can be rewritten. */
  itemTargets: Map<string, string>
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

export function buildModules(modules: ModuleIn[], targets: Targets): ModulesResult {
  const notes: RepoNote[] = []
  const itemTargets = new Map<string, string>()
  const lines: string[] = []
  const dropped = new Map<string, string[]>()
  let nested = 0
  let named = 0

  for (const m of modules) {
    const entries: string[] = []
    for (const item of m.items) {
      const title = (item.title ?? '').replace(/\s+/g, ' ').trim()
      const remember = (path: string) => {
        if (item.id !== undefined) itemTargets.set(String(item.id), path)
      }
      let entry: string | null = null
      switch (item.type) {
        case 'SubHeader':
          entry = title ? `{ header = ${tomlString(title)} }` : null
          break
        case 'ExternalUrl':
          if (item.external_url && /^https?:\/\//i.test(item.external_url)) {
            entry = `{ url = ${tomlString(item.external_url)}, title = ${tomlString(title || item.external_url)} }`
          }
          break
        case 'Page': {
          const path = item.page_url ? targets.page(item.page_url) : null
          if (path) {
            entry = tomlString(path)
            remember(path)
          } else if (item.page_url) {
            entry = `{ page = ${tomlString(item.page_url)}${title ? `, title = ${tomlString(title)}` : ''} }`
            named++
          }
          break
        }
        case 'Assignment':
        case 'Discussion': {
          const id = item.content_id
          if (typeof id !== 'number') break
          const path = item.type === 'Assignment' ? targets.assignment(id) : targets.discussion(id)
          if (path) {
            entry = tomlString(path)
            remember(path)
          } else {
            const key = item.type === 'Assignment' ? 'assignment' : 'discussion'
            entry = `{ ${key} = ${id}${title ? `, title = ${tomlString(title)}` : ''} }`
            named++
          }
          break
        }
        case 'Quiz': {
          const id = item.content_id
          if (typeof id !== 'number') break
          const path = targets.quiz(id)
          if (path) {
            entry = tomlString(path)
            remember(path)
          } else {
            entry = `{ quiz = ${id}${title ? `, title = ${tomlString(title)}` : ''} }`
            named++
          }
          break
        }
        case 'File': {
          const id = item.content_id
          if (typeof id !== 'number') break
          const path = targets.file(id)
          if (path) {
            entry = tomlString(path)
            remember(path)
          } else {
            entry = `{ file = ${id}${title ? `, title = ${tomlString(title)}` : ''} }`
            named++
          }
          break
        }
        default:
          break
      }
      if (entry === null) {
        dropped.set(item.type, [...(dropped.get(item.type) ?? []), `"${title || item.type}" in "${m.name}"`])
        continue
      }
      if ((item.indent ?? 0) > 0) nested++
      entries.push(entry)
    }
    lines.push('[[module]]', `title = ${tomlString(m.name.replace(/\s+/g, ' ').trim() || 'Module')}`)
    if (entries.length > 0) lines.push('items = [', ...entries.map((e) => `    ${e},`), ']')
    lines.push('')
  }

  for (const [type, list] of dropped) {
    const what = type === 'ExternalTool' ? 'external tool (LTI) item' : `${type} item`
    notes.push({
      severity: 'warning',
      message:
        `${plural(list.length, what)} cannot be written to canvas.toml (${list.slice(0, 5).join('; ')}${list.length > 5 ? '; and more' : ''}). ` +
        'A push rebuilds each module from the list in canvas.toml, so it would remove these from their modules in Canvas. Add them back by hand afterwards, or leave them out of the push.',
    })
  }
  if (nested > 0) {
    notes.push({
      severity: 'info',
      message: `${plural(nested, 'module item')} ${nested === 1 ? 'is' : 'are'} indented in Canvas. The format has no indentation, so a push would list ${nested === 1 ? 'it' : 'them'} flat.`,
    })
  }
  if (modules.length > 0) {
    notes.push({
      severity: 'info',
      message:
        `${plural(modules.length, 'module')} written to canvas.toml with item order and titles. Completion requirements, prerequisites, unlock dates and published state are not written. ` +
        (named > 0 ? `${plural(named, 'item')} ${named === 1 ? 'has' : 'have'} no file and ${named === 1 ? 'is' : 'are'} named by Canvas id (quizzes, files, and anything not written).` : ''),
    })
  }
  return { toml: lines.join('\n'), notes, itemTargets }
}
