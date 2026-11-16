/**
 * Which course files go into the folder, and where.
 *
 * A course can hold gigabytes of files, most of them never shown to a student through the content.
 * Only the files the exported content actually uses are written: those its pages, assignments,
 * discussions, quizzes and syllabus link to or show, and those a module lists. Each goes under
 * files/ in the same folders it has in Canvas. A file that is too large, or that Canvas will not
 * hand over, is left out and named in the report rather than skipped quietly.
 *
 * Pure: no network, no disk.
 */
import { sanitizeFileName, uniqueName } from './markdownNames'

/** One file's size limit, and the limit for everything together; past either, the file is left out. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024
export const MAX_TOTAL_BYTES = 300 * 1024 * 1024

export interface RawFile {
  id: number
  display_name?: string | null
  filename?: string | null
  folder_id?: number | null
  size?: number | null
  url?: string | null
  locked?: boolean
}

export interface RawFolder {
  id: number
  full_name?: string | null
}

/** The ids of this course's files that some text links to or shows. */
export function findFileRefs(text: string | null | undefined, courseId: string): Set<string> {
  const ids = new Set<string>()
  if (!text) return ids
  const re = new RegExp(`/courses/${courseId.replace(/[^0-9]/g, '')}/files/(\\d+)`, 'g')
  for (const m of text.matchAll(re)) ids.add(m[1])
  return ids
}

/** "course files/Images/Week 1" to ["Images", "Week 1"]. The top folder is the course's own and adds nothing. */
export function folderParts(fullName: string | null | undefined): string[] {
  const parts = (fullName ?? '').split('/').map((p) => p.trim()).filter(Boolean)
  if (parts[0]?.toLowerCase() === 'course files') parts.shift()
  return parts.map((p) => sanitizeFileName(p, 'folder'))
}

export interface PlannedFile {
  id: string
  /** Path in the folder, such as files/Images/diagram.png. */
  key: string
  title: string
  url: string
  size: number
}

export interface FilePlan {
  download: PlannedFile[]
  /** Files that were wanted but cannot be written, with the reason. */
  left: Array<{ title: string; reason: string }>
}

/** Decides, for each wanted file, where it goes or why it does not. */
export function planFiles(wanted: Set<string>, files: RawFile[], folders: RawFolder[]): FilePlan {
  const byFolder = new Map(folders.map((f) => [f.id, folderParts(f.full_name)]))
  const byId = new Map(files.map((f) => [String(f.id), f]))
  const takenByDir = new Map<string, Set<string>>()
  const download: PlannedFile[] = []
  const left: FilePlan['left'] = []
  let total = 0
  for (const id of [...wanted].sort((a, b) => Number(a) - Number(b))) {
    const f = byId.get(id)
    if (!f) {
      left.push({ title: `file ${id}`, reason: 'Canvas does not list it (deleted, or in another course)' })
      continue
    }
    const title = (f.display_name ?? f.filename ?? `file-${id}`).trim() || `file-${id}`
    const size = Number(f.size ?? 0)
    if (!f.url) {
      left.push({ title, reason: 'Canvas gave no download address (locked or hidden)' })
      continue
    }
    if (size > MAX_FILE_BYTES) {
      left.push({ title, reason: `it is ${Math.round(size / 1048576)} MB, over the ${MAX_FILE_BYTES / 1048576} MB limit for one file` })
      continue
    }
    if (total + size > MAX_TOTAL_BYTES) {
      left.push({ title, reason: `the ${MAX_TOTAL_BYTES / 1048576} MB limit for all files together was reached` })
      continue
    }
    total += size
    const dir = ['files', ...(byFolder.get(f.folder_id ?? -1) ?? [])].join('/')
    const taken = takenByDir.get(dir) ?? new Set<string>()
    takenByDir.set(dir, taken)
    const name = uniqueName(sanitizeFileName(title, `file-${id}`), taken)
    download.push({ id, key: `${dir}/${name}`, title, url: f.url, size })
  }
  return { download, left }
}
