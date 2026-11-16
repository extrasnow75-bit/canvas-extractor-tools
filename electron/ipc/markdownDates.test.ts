import { describe, it, expect } from 'vitest'
import { DateInput, planDates, simulate, addDays } from './markdownDates'

const TZ = 'America/Denver'
const minute = (iso: string | null) => (iso ? new Date(Math.floor(Date.parse(iso) / 60_000) * 60_000).toISOString() : null)

function input(key: string, due: string | null, extra: Partial<DateInput> = {}): DateInput {
  return { key, kind: 'lab', points: 10, dueAt: due, unlockAt: null, lockAt: null, ...extra }
}

/** Every item that can be written must come back from the format's own rule exactly. */
function roundTrips(inputs: DateInput[], plan = planDates(inputs, TZ)) {
  for (const p of plan.items) {
    const source = inputs.find((i) => i.key === p.key) as DateInput
    const got = simulate(plan, p)
    if (p.week === null) {
      expect(got).toBeNull()
      continue
    }
    expect(got?.due, `${p.key} due`).toBe(minute(source.dueAt))
    if (!p.problems.length) {
      expect(got?.unlock, `${p.key} unlock`).toBe(minute(source.unlockAt))
      expect(got?.lock, `${p.key} lock`).toBe(minute(source.lockAt))
    }
  }
  return plan
}

describe('planDates', () => {
  it('makes the Monday of the earliest due date week 1 and numbers the rest', () => {
    // Fri 2026-09-11 23:59 MDT, then the Tuesday of the next week.
    const plan = roundTrips([
      input('a', '2026-09-12T05:59:00Z', { lockAt: '2026-09-14T05:59:00Z' }),
      input('b', '2026-09-23T05:59:00Z', { lockAt: '2026-09-25T05:59:00Z' }),
    ])
    expect(plan.firstMonday).toBe('2026-09-07')
    expect(plan.items.map((i) => i.week)).toEqual([1, 3])
    expect(plan.items[0].due).toBe('fri 23:59')
    expect(plan.weeks).toBe(3)
  })

  it('reproduces unlock, due and lock exactly when they fit the format', () => {
    const plan = roundTrips([
      input('a', '2026-09-12T05:59:00Z', {
        unlockAt: '2026-09-07T06:00:00Z',
        lockAt: '2026-09-14T05:59:00Z',
      }),
    ])
    expect(plan.items[0].problems).toEqual([])
    expect(plan.items[0].overrides.unlock).toBe('mon 00:00')
  })

  it('keeps wall-clock times across the daylight saving change', () => {
    // US clocks went back on 2026-11-01. A Sat-night due before it and a Mon-night due after it
    // must both still read 23:59 local, though the UTC offsets differ.
    const plan = roundTrips([
      input('before', '2026-11-01T05:59:00Z', { lockAt: '2026-11-03T06:59:00Z' }),
      input('after', '2026-11-03T06:59:00Z', { lockAt: '2026-11-05T06:59:00Z' }),
    ])
    expect(plan.items[0].problems).toEqual([])
    expect(plan.items[1].problems).toEqual([])
    expect(plan.items.map((i) => i.due)).toEqual(['sat 23:59', 'mon 23:59'])
  })

  it('uses the commonest weekday and time as the policy, and overrides the rest', () => {
    const plan = roundTrips([
      input('a', '2026-09-12T05:59:00Z', { lockAt: '2026-09-12T05:59:00Z' }),
      input('b', '2026-09-19T05:59:00Z', { lockAt: '2026-09-19T05:59:00Z' }),
      input('c', '2026-09-22T05:59:00Z', { lockAt: '2026-09-22T05:59:00Z' }),
    ])
    expect(plan.policies.lab?.due).toBe('fri 23:59')
    expect(plan.items[2].overrides).toEqual({ due: 'mon 23:59' })
    expect(plan.items[0].overrides).toEqual({})
  })

  it('treats grace days like any other per-item value', () => {
    const plan = roundTrips([
      input('a', '2026-09-12T05:59:00Z', { lockAt: '2026-09-12T05:59:00Z' }),
      input('b', '2026-09-19T05:59:00Z', { lockAt: '2026-09-19T05:59:00Z' }),
      input('c', '2026-09-26T05:59:00Z', { lockAt: '2026-09-29T05:59:00Z' }),
    ])
    expect(plan.policies.lab?.graceDays).toBe(0)
    expect(plan.items[2].overrides.grace_days).toBe(3)
  })

  it('warns that an item with no lock date will gain one', () => {
    const plan = planDates([input('a', '2026-09-12T05:59:00Z')], TZ)
    expect(plan.items[0].problems.join(' ')).toMatch(/no lock date/i)
    // And the dates it does write are still its own.
    expect(simulate(plan, plan.items[0])?.due).toBe(minute('2026-09-12T05:59:00Z'))
  })

  it('cannot write a lock date at a different time of day, and says so', () => {
    const plan = planDates([input('a', '2026-09-12T05:59:00Z', { lockAt: '2026-09-14T17:00:00Z' })], TZ)
    expect(plan.items[0].problems.join(' ')).toMatch(/whole number of days/)
  })

  it('cannot write an unlock date in an earlier week, and says so', () => {
    const plan = planDates(
      [input('a', '2026-09-19T05:59:00Z', { unlockAt: '2026-09-07T06:00:00Z', lockAt: '2026-09-19T05:59:00Z' })],
      TZ,
    )
    expect(plan.items[0].unlock).toBeNull()
    expect(plan.items[0].problems.join(' ')).toMatch(/inside the week/)
  })

  it('does not place an item that has no due date', () => {
    const plan = planDates([input('a', '2026-09-12T05:59:00Z'), input('b', null)], TZ)
    const b = plan.items[1]
    expect(b.week).toBeNull()
    expect(b.problems.join(' ')).toMatch(/No due date/)
    expect(plan.totalPoints).toBe(10)
    expect(plan.policies.lab).toBeDefined()
  })

  it('sets the last day of instruction no earlier than any lock date, so nothing is cut short', () => {
    const plan = roundTrips([input('a', '2026-09-12T05:59:00Z', { lockAt: '2026-09-18T05:59:00Z' })])
    expect(plan.lastDay >= '2026-09-17').toBe(true)
    expect(plan.finalsStart > plan.lastDay).toBe(true)
  })

  it('totals the points of the items it places', () => {
    const plan = planDates([input('a', '2026-09-12T05:59:00Z', { points: 12.5 }), input('b', '2026-09-19T05:59:00Z', { points: 7.5 })], TZ)
    expect(plan.totalPoints).toBe(20)
  })

  it('falls back to the default zone for an unknown one, and copes with an empty course', () => {
    const plan = planDates([], 'Not/AZone', new Date('2026-09-10T12:00:00Z'))
    expect(plan.timezone).toBe('America/Denver')
    expect(plan.firstMonday).toBe('2026-09-07')
    expect(plan.weeks).toBe(1)
  })

  it('works in another zone', () => {
    const inputs = [input('a', '2026-09-12T14:30:00Z', { lockAt: '2026-09-12T14:30:00Z' })]
    const plan = planDates(inputs, 'Pacific/Auckland')
    expect(plan.items[0].due).toBe('sun 02:30')
    expect(simulate(plan, plan.items[0])?.due).toBe(minute(inputs[0].dueAt))
  })
})

describe('addDays', () => {
  it('moves across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
})
