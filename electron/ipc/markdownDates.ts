/**
 * Working out a term skeleton from the dates Canvas already holds.
 *
 * The course repository format does not store dates. It stores a term start, a week number on
 * each item, and a weekday and time per kind of item, and derives every due, unlock and lock date
 * from those. An export therefore has to invent the skeleton that reproduces what Canvas has:
 * the Monday of the earliest due date becomes week 1, every item gets the week its due date
 * falls in, and a weekday and clock time says where in that week.
 *
 * Not every Canvas date can be written that way. The format derives an unlock date inside the
 * item's own week, a lock date a whole number of days after the due date at the same time of day,
 * and always needs a due date. What cannot be reproduced is reported, never quietly changed.
 *
 * Pure: no network, no disk. `simulate` is a copy of the format's own rule, used to check that a
 * plan gives back the dates it was made from.
 */

/** Why an undated item is written outside the graded folders. Reported once for all such items, not per item. */
export const NO_DUE_DATE =
  'No due date in Canvas. The format places every graded item in a week by its due date, so this one is written outside the graded folders and a push will not touch it.'

export type ItemKind = 'lab' | 'discussion' | 'quiz'

export interface DateInput {
  key: string
  kind: ItemKind
  points: number
  dueAt: string | null
  unlockAt: string | null
  lockAt: string | null
}

export interface Overrides {
  due?: string
  unlock?: string
  grace_days?: number
}

export interface PlannedItem {
  key: string
  kind: ItemKind
  points: number
  /** Null when the item has no due date, so it cannot be placed in a week. */
  week: number | null
  due: string | null
  unlock: string | null
  graceDays: number
  overrides: Overrides
  /** Why this item's dates will differ from Canvas's after a push. Empty when they match. */
  problems: string[]
}

export interface DatePlan {
  timezone: string
  firstMonday: string
  weeks: number
  lastDay: string
  finalsStart: string
  finalsEnd: string
  totalPoints: number
  policies: Partial<Record<ItemKind, { due: string; graceDays: number }>>
  items: PlannedItem[]
}

export const DEFAULT_TIMEZONE = 'America/Denver'
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']

function validZone(tz: string | null | undefined): string {
  if (!tz) return DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz
  } catch {
    return DEFAULT_TIMEZONE
  }
}

interface Local {
  date: string
  hh: string
  mm: string
  /** 0 = Monday. */
  weekday: number
}

function localParts(iso: string, tz: string): Local {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
  })
  const p: Record<string, string> = {}
  for (const part of f.formatToParts(new Date(iso))) p[part.type] = part.value
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday)
  return { date: `${p.year}-${p.month}-${p.day}`, hh: p.hour, mm: p.minute, weekday }
}

const asUtc = (d: string): number => Date.parse(`${d}T00:00:00Z`)

export function addDays(date: string, n: number): string {
  return new Date(asUtc(date) + n * 86_400_000).toISOString().slice(0, 10)
}

function daysBetween(a: string, b: string): number {
  return Math.round((asUtc(b) - asUtc(a)) / 86_400_000)
}

function mondayOf(date: string): string {
  const weekday = (new Date(asUtc(date)).getUTCDay() + 6) % 7
  return addDays(date, -weekday)
}

/** How far the zone's wall clock is ahead of UTC at this instant, in milliseconds. */
function offsetMs(instantMs: number, tz: string): number {
  const l = localParts(new Date(instantMs).toISOString(), tz)
  const wall = Date.parse(`${l.date}T${l.hh}:${l.mm}:00Z`)
  return wall - Math.floor(instantMs / 60_000) * 60_000
}

/** The instant at which the clock in `tz` reads this date and time. */
function zonedInstant(date: string, hh: string, mm: string, tz: string): Date {
  const guess = Date.parse(`${date}T${hh}:${mm}:00Z`)
  const first = offsetMs(guess, tz)
  let instant = guess - first
  const second = offsetMs(instant, tz)
  if (second !== first) instant = guess - second
  return new Date(instant)
}

const clockOf = (l: Local): string => `${l.hh}:${l.mm}`
const specOf = (l: Local): string => `${DAYS[l.weekday]} ${clockOf(l)}`

function mode(values: string[]): string {
  const counts = new Map<string, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best = values[0]
  for (const [v, n] of counts) if (n > (counts.get(best) ?? 0)) best = v
  return best
}

const label = (iso: string, tz: string): string => {
  const l = localParts(iso, tz)
  return `${DAYS[l.weekday]} ${l.date} ${clockOf(l)}`
}

export function planDates(inputs: DateInput[], tzIn: string | null | undefined, today = new Date()): DatePlan {
  const tz = validZone(tzIn)
  const dated = inputs.filter((i) => i.dueAt)

  const earliest = dated.length
    ? dated.map((i) => localParts(i.dueAt as string, tz).date).sort()[0]
    : localParts(today.toISOString(), tz).date
  const firstMonday = mondayOf(earliest)

  const items: PlannedItem[] = inputs.map((input) => {
    const base: PlannedItem = {
      key: input.key,
      kind: input.kind,
      points: input.points,
      week: null,
      due: null,
      unlock: null,
      graceDays: 0,
      overrides: {},
      problems: [],
    }
    if (!input.dueAt) {
      base.problems.push(NO_DUE_DATE)
      return base
    }

    const due = localParts(input.dueAt, tz)
    const week = Math.floor(daysBetween(firstMonday, due.date) / 7) + 1
    const item: PlannedItem = { ...base, week, due: specOf(due) }

    if (input.unlockAt) {
      const unlock = localParts(input.unlockAt, tz)
      const sameWeek = mondayOf(unlock.date) === mondayOf(due.date)
      if (sameWeek && Date.parse(input.unlockAt) <= Date.parse(input.dueAt)) {
        item.unlock = specOf(unlock)
      } else {
        item.problems.push(
          `Available from ${label(input.unlockAt, tz)} cannot be written: the format only allows an unlock date inside the week the item is due. A push will clear it.`,
        )
      }
    }

    if (input.lockAt) {
      const lock = localParts(input.lockAt, tz)
      const days = daysBetween(due.date, lock.date)
      if (days >= 0 && clockOf(lock) === clockOf(due) && Date.parse(input.lockAt) >= Date.parse(input.dueAt)) {
        item.graceDays = days
      } else {
        item.problems.push(
          `Until ${label(input.lockAt, tz)} cannot be written: the format locks an item a whole number of days after its due date, at the same time of day. A push will lock it at ${label(input.dueAt, tz)} instead.`,
        )
      }
    } else {
      item.problems.push(
        'Has no lock date in Canvas. The format always sets one, so a push would lock it at its due date and stop late submissions.',
      )
    }
    return item
  })

  const placed = items.filter((i) => i.week !== null)

  const policies: DatePlan['policies'] = {}
  for (const kind of ['lab', 'discussion', 'quiz'] as const) {
    const ofKind = placed.filter((i) => i.kind === kind)
    if (ofKind.length === 0) continue
    policies[kind] = {
      due: mode(ofKind.map((i) => i.due as string)),
      graceDays: Number(mode(ofKind.map((i) => String(i.graceDays)))),
    }
  }
  for (const item of placed) {
    const policy = policies[item.kind]
    if (!policy) continue
    if (item.due !== policy.due) item.overrides.due = item.due as string
    if (item.unlock) item.overrides.unlock = item.unlock
    if (item.graceDays !== policy.graceDays) item.overrides.grace_days = item.graceDays
  }

  // The last day of instruction caps every lock date, so it has to be no earlier than any of them.
  const endDates = placed.map((i) => {
    const input = inputs.find((x) => x.key === i.key) as DateInput
    const due = localParts(input.dueAt as string, tz)
    return addDays(due.date, i.graceDays)
  })
  const lastDay = endDates.length ? endDates.sort().at(-1) as string : addDays(firstMonday, 6)
  const weeks = Math.max(1, ...placed.map((i) => i.week as number))
  const totalPoints = Math.round(placed.reduce((sum, i) => sum + i.points, 0) * 1e6) / 1e6

  return {
    timezone: tz,
    firstMonday,
    weeks,
    lastDay,
    finalsStart: addDays(lastDay, 1),
    finalsEnd: addDays(lastDay, 5),
    totalPoints,
    policies,
    items,
  }
}

export interface SimulatedDates {
  due: string
  unlock: string | null
  lock: string
}

/**
 * The dates the course repository format would derive for one planned item. A copy of its rule:
 * the Monday of the item's week, plus a weekday and clock time; a lock date a number of days after
 * the due date at the same time of day, never later than the last day of instruction.
 */
export function simulate(plan: DatePlan, item: PlannedItem): SimulatedDates | null {
  if (item.week === null || item.due === null) return null
  const tz = plan.timezone
  const policy = plan.policies[item.kind]
  const monday = addDays(plan.firstMonday, 7 * (item.week - 1))
  const at = (spec: string): Date => {
    const [day, clock] = spec.split(' ')
    const [hh, mm] = clock.split(':')
    return zonedInstant(addDays(monday, DAYS.indexOf(day)), hh, mm, tz)
  }

  const dueSpec = item.overrides.due ?? policy?.due ?? item.due
  const due = at(dueSpec)
  const unlockSpec = item.overrides.unlock ?? null
  const grace = item.overrides.grace_days ?? policy?.graceDays ?? 0

  const dueLocal = localParts(due.toISOString(), tz)
  const lockDate = addDays(dueLocal.date, grace)
  const lock = zonedInstant(lockDate, dueLocal.hh, dueLocal.mm, tz)
  const cutoff = zonedInstant(plan.lastDay, '23', '59', tz)
  const capped = lock.getTime() <= cutoff.getTime() ? lock : cutoff

  const minute = (d: Date) => new Date(Math.floor(d.getTime() / 60_000) * 60_000).toISOString()
  return { due: minute(due), unlock: unlockSpec ? minute(at(unlockSpec)) : null, lock: minute(capped) }
}

/** Describes a planned item for the report: "Week 3, tue 23:59". */
export function describePlacement(item: PlannedItem): string {
  if (item.week === null) return 'not placed'
  return `Week ${item.week}, ${item.overrides.due ?? item.due}`
}
