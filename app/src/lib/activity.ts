/**
 * Team activity — who is calling, who has gone quiet. Pure arithmetic on the
 * `calls` rows a manager can already read, bucketed by Asia/Colombo calendar
 * day. Sunday is not a working day, so a Monday morning doesn't flag everyone.
 *
 * Built because production showed calls stopping completely for 24 days before
 * anyone noticed. The rule: two working days with no calls is "silent", and a
 * manager sees it the next morning.
 */

export interface ActivityCall {
  rep: string | null
  createdat: string | null
}

export interface RosterMember {
  /** canonicalRepKey of the username or name. */
  key: string
  name: string
  role: string
}

/** silent = called in the last 30 days, then stopped. inactive = nothing for 30+ days. */
export type ActivityStatus = 'active' | 'quiet' | 'silent' | 'inactive' | 'never'

export interface PersonActivity {
  key: string
  name: string
  role: string
  onRoster: boolean
  today: number
  /** Oldest → newest, the last 7 calendar days including today. */
  last7: number[]
  /** Average calls per working day over the last 30 calendar days. */
  avg30: number
  lastCallDay: string | null
  /** Working days since the last call, not counting today. */
  silentWorkingDays: number
  status: ActivityStatus
}

export interface TeamActivity {
  people: PersonActivity[]
  todayTotal: number
  /** Team calls per day, oldest → newest, last 7 days. */
  last7: number[]
  /** Labels for `last7` ("Mon", "Tue"…). */
  last7Labels: string[]
  silent: PersonActivity[]
}

export const SILENT_AFTER_WORKING_DAYS = 2
const TZ = 'Asia/Colombo'

export function colomboDay(instant: number): string {
  return new Date(instant).toLocaleDateString('en-CA', { timeZone: TZ })
}

function weekday(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

function shiftDay(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function isWorkingDay(ymd: string): boolean {
  return weekday(ymd) !== 0
}

/** Working days strictly after `from` and strictly before `to`. */
export function workingDaysBetween(from: string, to: string): number {
  let n = 0
  for (let d = shiftDay(from, 1); d < to; d = shiftDay(d, 1)) if (isWorkingDay(d)) n++
  return n
}

const LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function teamActivity(
  calls: ActivityCall[],
  roster: RosterMember[],
  canonical: (s: string | null | undefined) => string,
  now: number = Date.now()
): TeamActivity {
  const today = colomboDay(now)
  const days7 = Array.from({ length: 7 }, (_, i) => shiftDay(today, i - 6))
  const start30 = shiftDay(today, -29)
  const workingIn30 = Array.from({ length: 30 }, (_, i) => shiftDay(today, i - 29)).filter(isWorkingDay).length

  // key → day → count, and key → latest day
  const perDay = new Map<string, Map<string, number>>()
  const latest = new Map<string, string>()
  for (const c of calls) {
    const key = canonical(c.rep).trim()
    const t = Date.parse(c.createdat ?? '')
    if (!key || Number.isNaN(t)) continue
    const day = colomboDay(t)
    const m = perDay.get(key) ?? new Map<string, number>()
    m.set(day, (m.get(day) ?? 0) + 1)
    perDay.set(key, m)
    if (!latest.has(key) || day > latest.get(key)!) latest.set(key, day)
  }

  const people = new Map<string, PersonActivity>()
  const build = (key: string, name: string, role: string, onRoster: boolean): PersonActivity => {
    const m = perDay.get(key) ?? new Map<string, number>()
    const last7 = days7.map((d) => m.get(d) ?? 0)
    let in30 = 0
    // Every call counts, Sunday included; the divisor is working days only.
    for (const [d, n] of m) if (d >= start30 && d <= today) in30 += n
    const lastCallDay = latest.get(key) ?? null
    const todayCount = m.get(today) ?? 0
    const silentWorkingDays = lastCallDay ? workingDaysBetween(lastCallDay, today) : 0
    const status: ActivityStatus = !lastCallDay
      ? 'never'
      : lastCallDay < start30
        ? 'inactive'
        : todayCount > 0
        ? 'active'
        : silentWorkingDays >= SILENT_AFTER_WORKING_DAYS
          ? 'silent'
          : 'quiet'
    return {
      key,
      name,
      role,
      onRoster,
      today: todayCount,
      last7,
      avg30: workingIn30 ? in30 / workingIn30 : 0,
      lastCallDay,
      silentWorkingDays,
      status,
    }
  }

  for (const r of roster) {
    if (!r.key || people.has(r.key)) continue
    people.set(r.key, build(r.key, r.name, r.role, true))
  }
  // Someone logging calls who isn't on the roster still counts — and is flagged.
  for (const [key, day] of latest) {
    if (people.has(key) || day < start30) continue
    people.set(key, build(key, key, '', false))
  }

  const order: Record<ActivityStatus, number> = { silent: 0, quiet: 1, active: 2, inactive: 3, never: 4 }
  const list = [...people.values()].sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      (a.status === 'silent' ? b.silentWorkingDays - a.silentWorkingDays : 0) ||
      b.today - a.today ||
      b.avg30 - a.avg30
  )

  return {
    people: list,
    todayTotal: list.reduce((s, p) => s + p.today, 0),
    last7: days7.map((d) => [...perDay.values()].reduce((s, m) => s + (m.get(d) ?? 0), 0)),
    last7Labels: days7.map((d) => LABELS[weekday(d)]),
    // Only people who were calling recently can go silent; inactive and never are separate problems.
    silent: list.filter((p) => p.status === 'silent'),
  }
}
