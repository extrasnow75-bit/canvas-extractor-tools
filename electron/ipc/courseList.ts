/**
 * The list of courses a person can choose from, instead of pasting a course address.
 *
 * Only courses where the person is a teacher, TA or designer are offered: those are the ones
 * worth extracting, and a student cannot read most of what the tools need. Pure logic lives here
 * so it can be tested without Canvas; `listMyCourses` is the one function that talks to it.
 */
import { canvasGet, canvasGetLimited, isAllowedCanvasHost, type CourseRef } from './canvasUtils'

/** 'admin' is someone who administers the Canvas account the course sits in, with no enrollment in it. */
export type CourseRole = 'teacher' | 'ta' | 'designer' | 'admin'

export interface CourseChoice {
  id: string
  name: string
  code: string
  role: CourseRole
  /** What to show on the badge: the role's name in Canvas, which for a custom role such as "Course Administrator" is not "Teacher". */
  roleLabel: string
  /** Term name, or NO_TERM for courses with none (and for Canvas's "Default Term"), such as masters. */
  term: string
  /** Start of the term, for ordering newest first. Null when Canvas has none. */
  termStart: string | null
  ended: boolean
  /** A Blueprint (master) course. False when Canvas does not say. */
  blueprint: boolean
}

interface RawCourse {
  id: number
  name?: string
  course_code?: string
  workflow_state?: string
  blueprint?: boolean
  end_at?: string | null
  term?: { name?: string; start_at?: string | null; end_at?: string | null } | null
  enrollments?: Array<{ type?: string; role?: string }>
}

/** The group for masters and templates, which belong to no real term. */
// The picker adds "master and template courses" beside this name; src/components/courseFilter.ts
// holds the same word, since the screen cannot import from here.
export const NO_TERM = 'No term'

const isRealTerm = (name: string | undefined): boolean => Boolean(name?.trim()) && !/^default term$/i.test(name as string)

/** Canvas writes the same role as "teacher" in some places and "TeacherEnrollment" in others. */
export function roleOf(type: string | undefined): CourseRole | null {
  const t = (type ?? '').toLowerCase().replace(/enrollment$/, '')
  if (t === 'teacher') return 'teacher'
  if (t === 'ta') return 'ta'
  if (t === 'designer') return 'designer'
  return null
}

const BUILT_IN_LABEL: Record<CourseRole, string> = { teacher: 'Teacher', ta: 'TA', designer: 'Designer', admin: 'Admin' }

/**
 * The words for the badge. Canvas builds a custom role (Course Administrator, Lead Designer…) on
 * top of one of the built-in types, so `type` says "TeacherEnrollment" for it too; the custom
 * name is in `role`. A built-in role repeats the type there ("TeacherEnrollment"), which is not a
 * name to show. Several enrollments in one course give several names, each once.
 */
export function roleLabelOf(enrollments: Array<{ type?: string; role?: string }>): string {
  const labels: string[] = []
  for (const e of enrollments) {
    const base = roleOf(e.type)
    if (base === null) continue
    const custom = (e.role ?? '').trim()
    const label = custom && roleOf(custom) === null ? custom : BUILT_IN_LABEL[base]
    if (!labels.includes(label)) labels.push(label)
  }
  return labels.join(', ')
}

const PRIORITY: CourseRole[] = ['teacher', 'designer', 'ta']

/**
 * Reduces Canvas's course records to the ones to offer, newest term first, then by name.
 *
 * `adminRaw` is the courses of accounts the person administers. An account admin usually has no
 * enrollment, so these never appear in their own course list; any not already listed there are
 * added with the 'admin' role. A course the person is also enrolled in keeps the enrollment role.
 */
export function chooseCourses(raw: RawCourse[], now = new Date(), adminRaw: RawCourse[] = []): CourseChoice[] {
  const seen = new Set<number>()
  const out: CourseChoice[] = []
  const add = (c: RawCourse, role: CourseRole, roleLabel: string) => {
    seen.add(c.id)
    const real = isRealTerm(c.term?.name)
    const endAt = real ? (c.term?.end_at ?? c.end_at ?? null) : null
    out.push({
      id: String(c.id),
      name: c.name?.trim() || `Course ${c.id}`,
      code: c.course_code?.trim() ?? '',
      role,
      roleLabel,
      term: real ? (c.term?.name as string).trim() : NO_TERM,
      termStart: real ? (c.term?.start_at ?? null) : null,
      // A course with no term is never "ended": masters stay in use, and the group is not labelled by it.
      ended: real && (c.workflow_state === 'completed' || (endAt !== null && Date.parse(endAt) < now.getTime())),
      blueprint: c.blueprint === true,
    })
  }
  for (const c of raw) {
    if (seen.has(c.id)) continue
    const roles = (c.enrollments ?? []).map((e) => roleOf(e.type)).filter((r): r is CourseRole => r !== null)
    if (roles.length === 0) continue
    add(c, PRIORITY.find((p) => roles.includes(p)) as CourseRole, roleLabelOf(c.enrollments ?? []))
  }
  for (const c of adminRaw) {
    if (!seen.has(c.id)) add(c, 'admin', BUILT_IN_LABEL.admin)
  }
  return out.sort((a, b) => {
    // Masters and templates first, by name: for a designer they are the courses opened most.
    // Then terms, newest first, with a term name breaking ties between equal dates.
    if ((a.term === NO_TERM) !== (b.term === NO_TERM)) return a.term === NO_TERM ? -1 : 1
    const sa = a.termStart ? Date.parse(a.termStart) : -Infinity
    const sb = b.termStart ? Date.parse(b.termStart) : -Infinity
    return sb - sa || a.term.localeCompare(b.term) || a.name.localeCompare(b.name)
  })
}

/**
 * Turns whatever was typed for a Canvas site into its address, or null when it is not an
 * instructure.com site. "myschool.instructure.com", "https://myschool.instructure.com/" and a
 * full course address all give "https://myschool.instructure.com".
 */
export function normalizeSite(input: string): string | null {
  const text = input.trim()
  if (!text) return null
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    if (url.protocol !== 'https:' || !isAllowedCanvasHost(url.hostname)) return null
    return url.origin
  } catch {
    return null
  }
}

const QUERY = 'include[]=term&state[]=available&state[]=unpublished'

/**
 * The accounts endpoint names its states differently: "created" and "claimed" are the
 * unpublished ones, and it does not accept "unpublished".
 */
const ADMIN_QUERY = 'include[]=term&state[]=created&state[]=claimed&state[]=available'

/** Requests (100 courses each) allowed across all the accounts a person administers. */
const ADMIN_COURSE_PAGES = 30

/**
 * Fetches the courses of the accounts a person administers. Stops after ADMIN_COURSE_PAGES
 * requests; `truncated` is true when courses were left out, either because of that limit or
 * because one account could not be read. Courses already read are kept either way.
 */
async function listAdminCourses(ref: CourseRef): Promise<{ courses: RawCourse[]; truncated: boolean }> {
  // Canvas lists accounts only for people who can manage them; for everyone else this is empty.
  let accounts: Array<{ id: number }>
  try {
    accounts = await canvasGet<{ id: number }>('/accounts', ref, 100, 5)
  } catch {
    return { courses: [], truncated: false }
  }
  const courses: RawCourse[] = []
  let truncated = false
  let left = ADMIN_COURSE_PAGES
  for (const account of accounts) {
    if (left <= 0) {
      truncated = true
      break
    }
    try {
      const got = await canvasGetLimited<RawCourse>(`/accounts/${account.id}/courses?${ADMIN_QUERY}`, ref, left)
      courses.push(...got.items)
      left -= Math.max(got.pages, 1)
      if (got.more) truncated = true
    } catch {
      // A sub-account the person cannot list courses in; the others are still worth showing.
      left -= 1
      truncated = true
    }
  }
  return { courses, truncated }
}

/**
 * Fetches the person's courses from one Canvas site: current, past, and those in accounts they
 * administer, all at once. `truncated` is true when an admin's list was cut short.
 */
export async function listMyCourses(
  baseUrl: string,
  token: string,
): Promise<{ courses: CourseChoice[]; truncated: boolean }> {
  const ref: CourseRef = { baseUrl, courseId: '', token }
  const [current, past, admin] = await Promise.all([
    canvasGet<RawCourse>(`/courses?${QUERY}`, ref),
    // The current list is still useful if the past one fails.
    canvasGet<RawCourse>(`/courses?${QUERY}&state[]=completed&enrollment_state=completed`, ref).catch(() => [] as RawCourse[]),
    // Account admins have no enrollment in the courses they manage, so those never show up above.
    listAdminCourses(ref),
  ])
  return { courses: chooseCourses([...current, ...past], new Date(), admin.courses), truncated: admin.truncated }
}
