import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { ErrorState } from '../../components/shared/ErrorState'
import { Skeleton } from '../../components/ui/Skeleton'
import { useCalls } from '../../api/calls'
import { useSalesUsers } from '../../api/users'
import { describeReadError } from '../../api/writeError'
import { SILENT_AFTER_WORKING_DAYS, teamActivity, type ActivityStatus, type PersonActivity } from '../../lib/activity'
import { formatListDate } from '../../lib/format'
import { canonicalRepKey, displayRepName } from '../../lib/repKey'

const TARGET_KEY = 'team-daily-target'
const DEFAULT_TARGET = 20

function readTarget(): number {
  try {
    const n = Number(localStorage.getItem(TARGET_KEY))
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_TARGET
  } catch {
    return DEFAULT_TARGET
  }
}

const STATUS: Record<ActivityStatus, { label: string; className: string }> = {
  active: { label: 'Calling today', className: 'bg-success/12 text-success' },
  quiet: { label: 'No calls yet today', className: 'bg-warning/12 text-warning' },
  silent: { label: 'Silent', className: 'bg-danger/12 text-danger' },
  inactive: { label: 'Inactive 30+ days', className: 'bg-surface-2 text-text-muted' },
  never: { label: 'Never logged a call', className: 'bg-surface-2 text-text-muted' },
}

function dateOf(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function Bars({ values, labels, height = 28 }: { values: number[]; labels?: string[]; height?: number }) {
  const max = Math.max(1, ...values)
  return (
    <div className="flex items-end gap-1" aria-hidden="true">
      {values.map((v, i) => (
        <div key={i} className="flex flex-col items-center gap-0.5">
          <div className="flex w-3.5 items-end rounded-sm bg-surface-2" style={{ height }}>
            <div
              className={clsx('w-full rounded-sm', v > 0 ? 'bg-brand' : 'bg-transparent')}
              style={{ height: `${Math.round((v / max) * 100)}%` }}
            />
          </div>
          {labels && <span className="text-[10px] leading-none text-text-subtle">{labels[i]}</span>}
        </div>
      ))}
    </div>
  )
}

function PersonRow({ p, target }: { p: PersonActivity; target: number }) {
  const s = STATUS[p.status]
  const pct = Math.min(100, Math.round((p.today / target) * 100))
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-3.5 py-2.5 last:border-b-0">
      <div className="flex min-w-[140px] flex-1 flex-col">
        <span className="text-base text-text">
          {p.onRoster ? p.name : displayRepName(p.name)}
          {!p.onRoster && <span className="text-2xs text-warning"> · not on the roster</span>}
        </span>
        <span className="text-2xs text-text-muted">
          {p.lastCallDay
            ? `Last call ${formatListDate(dateOf(p.lastCallDay))}${p.silentWorkingDays > 0 ? ` · ${p.silentWorkingDays} working ${p.silentWorkingDays === 1 ? 'day' : 'days'} ago` : ''}`
            : 'No calls on record'}
        </span>
      </div>
      <span className={clsx('inline-flex h-5 items-center rounded-sm px-2 text-xs font-medium', s.className)}>
        {p.status === 'silent' ? `Silent ${p.silentWorkingDays} days` : s.label}
      </span>
      <div className="flex w-[150px] flex-col gap-1">
        <span className="text-2xs tabular-nums text-text-muted">
          Today {p.today} / {target} · avg {p.avg30.toFixed(1)}/day
        </span>
        <div className="h-1.5 w-full rounded-sm bg-surface-2">
          <div className="h-1.5 rounded-sm bg-brand" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <Bars values={p.last7} height={22} />
    </li>
  )
}

/**
 * Managers' daily check: who is calling, who has gone silent. Exists because
 * production calls stopped completely for 24 days before anyone noticed.
 */
export function TeamPulse() {
  const calls = useCalls()
  const roster = useSalesUsers()
  const [target, setTarget] = useState(readTarget)

  const activity = useMemo(() => {
    const members = (roster.data ?? []).map((u) => ({
      key: canonicalRepKey(u.username || u.name).trim(),
      name: (u.name ?? '').trim() || displayRepName(u.username),
      role: (u.role ?? '').trim(),
    }))
    return teamActivity(calls.data ?? [], members, canonicalRepKey)
  }, [calls.data, roster.data])

  function changeTarget(raw: string) {
    const n = Math.max(1, Math.min(200, Math.round(Number(raw) || DEFAULT_TARGET)))
    setTarget(n)
    try {
      localStorage.setItem(TARGET_KEY, String(n))
    } catch {
      // Storage blocked: the target still applies for this visit.
    }
  }

  const error = calls.error ?? roster.error
  const main = activity.people.filter((p) => p.status !== 'inactive' && p.status !== 'never')
  const inactive = activity.people.filter((p) => p.status === 'inactive')
  const never = activity.people.filter((p) => p.status === 'never')
  const teamTarget = target * Math.max(1, main.length)

  return (
    <section className="flex flex-col gap-3" aria-labelledby="team-pulse-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="team-pulse-heading" className="font-display text-lg text-text">
          Team pulse
        </h2>
        <label className="flex items-center gap-2 text-sm text-text-muted">
          Daily target
          <input
            type="number"
            min={1}
            max={200}
            value={target}
            onChange={(e) => changeTarget(e.target.value)}
            className="focus-ring h-8 w-16 rounded-sm border border-border-strong bg-surface px-2 text-text"
            aria-label="Daily call target per person"
          />
          calls
        </label>
      </div>

      {error ? (
        <ErrorState {...describeReadError(error, 'team activity')} onRetry={() => void calls.refetch()} />
      ) : calls.isLoading || roster.isLoading ? (
        <Skeleton className="h-[160px] w-full rounded-md" />
      ) : (
        <>
          {activity.silent.length > 0 && (
            <p role="alert" className="rounded-md border border-danger/30 px-3.5 py-2.5 text-sm text-danger">
              Silent for {SILENT_AFTER_WORKING_DAYS}+ working days:{' '}
              {activity.silent
                .map((p) => `${p.onRoster ? p.name : displayRepName(p.name)} (${p.silentWorkingDays} days)`)
                .join(', ')}
              . Call them today.
            </p>
          )}

          <div className="flex flex-wrap items-end justify-between gap-4 rounded-md border border-border bg-surface px-3.5 py-3">
            <div className="flex flex-col">
              <span className="text-2xs text-text-muted">Team calls today</span>
              <span className="font-display text-2xl tabular-nums text-text">
                {activity.todayTotal} <span className="text-base text-text-muted">/ {teamTarget}</span>
              </span>
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className="text-2xs text-text-muted">Last 7 days</span>
              <Bars values={activity.last7} labels={activity.last7Labels} />
            </div>
          </div>

          {main.length > 0 ? (
            <ul className="overflow-hidden rounded-md border border-border bg-surface">
              {main.map((p) => (
                <PersonRow key={p.key} p={p} target={target} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-muted">Nobody has logged a call in the last 30 days.</p>
          )}

          {(inactive.length > 0 || never.length > 0) && (
            <p className="text-2xs text-text-muted">
              {inactive.length > 0 && `Inactive 30+ days: ${inactive.map((p) => p.name).join(', ')}. `}
              {never.length > 0 && `Never logged a call: ${never.map((p) => p.name).join(', ')}.`}
            </p>
          )}
        </>
      )}
    </section>
  )
}
