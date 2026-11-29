import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { ErrorState } from '../../components/shared/ErrorState'
import { StatCard } from '../../components/shared/StatCard'
import { Skeleton } from '../../components/ui/Skeleton'
import { describeReadError } from '../../api/writeError'
import { formatCurrency, formatDetailDate } from '../../lib/format'
import { displayRepName } from '../../lib/repKey'
import type { SituationStat } from '../../lib/intel'
import { useProspectViews } from '../prospects/useProspectList'
import { useIntelligence } from './useIntelligence'

const ATTEMPT_LABEL: Record<SituationStat['attempts'], string> = {
  '0': 'Not called yet',
  '1': '1 call',
  '2-3': '2–3 calls',
  '4+': '4+ calls',
}

function outcomeLabel(o: SituationStat['outcome']): string {
  return o === 'none' ? 'No call yet' : o === 'Other' ? 'Other outcome' : o
}

/**
 * Managers' view of the scoring model: what it learned from the team's own call
 * history, and where it says the best opportunities are right now. Every number
 * on Today and Prospects traces back to a row in the table below.
 */
export function SignalsPage() {
  const navigate = useNavigate()
  const intel = useIntelligence()
  const { views } = useProspectViews()
  const { calibration: cal } = intel

  const situations = useMemo(
    () => [...cal.situations.values()].sort((a, b) => b.rate - a.rate || b.examples - a.examples),
    [cal]
  )

  const top = useMemo(() => {
    return views
      .map((v) => ({ v, s: intel.scores.get(v.row.id) }))
      .filter((x): x is { v: typeof x.v; s: NonNullable<typeof x.s> } => Boolean(x.s))
      .sort((a, b) => b.s.score - a.s.score)
      .slice(0, 10)
  }, [views, intel.scores])

  const openPotential = useMemo(
    () => [...intel.scores.values()].reduce((sum, s) => sum + (s.expectedValue ?? 0), 0),
    [intel.scores]
  )

  if (intel.error) {
    return <ErrorState {...describeReadError(intel.error, 'call history')} />
  }
  if (intel.isLoading) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-[72px] w-full rounded-md" />
        <Skeleton className="h-[320px] w-full rounded-md" />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-[68ch] text-sm text-text-muted">
        Scores come from your own call history, not guesses. For each situation below, the app counts
        how many past prospects later said interested. Calls from the last {14} days with nothing after
        them are left out until they've had time to play out.
      </p>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Past situations learned from" value={cal.totalExamples.toLocaleString('en-US')} />
        <StatCard label="Overall interest rate" value={`${Math.round(cal.baseRate * 100)}%`} />
        <StatCard
          label="Expected value of open prospects"
          value={formatCurrency(openPotential)}
          potential
          hint="Chance of interest × package value, added up. A forecast of interest, not closed revenue."
        />
      </div>

      {intel.lastCallAt !== null && Date.now() - intel.lastCallAt > 3 * 86_400_000 && (
        <p role="alert" className="rounded-md border border-danger/30 px-3.5 py-2.5 text-sm text-danger">
          No calls logged for {Math.floor((Date.now() - intel.lastCallAt) / 86_400_000)} days (last on{' '}
          {formatDetailDate(new Date(intel.lastCallAt))}). Scores only stay accurate while calls are logged.
        </p>
      )}

      {!cal.enoughData && (
        <p className="rounded-md border border-warning/30 px-3.5 py-2.5 text-sm text-warning">
          Only {cal.totalExamples} examples so far. Chances lean on the overall average until more calls
          are logged.
        </p>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="font-display text-lg text-text">Best opportunities now</h2>
        {top.length === 0 ? (
          <p className="text-sm text-text-muted">No prospects to score yet.</p>
        ) : (
          <ul className="flex flex-col overflow-hidden rounded-md border border-border">
            {top.map(({ v, s }) => (
              <li key={v.row.id} className="border-b border-border last:border-b-0">
                <button
                  type="button"
                  onClick={() => navigate(`/prospects?focus=${encodeURIComponent(v.row.id)}`)}
                  className="focus-ring flex w-full items-center justify-between gap-3 bg-surface px-3.5 py-2.5 text-left transition-colors duration-[120ms] hover:bg-surface-2"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-base text-text">{v.row.name || 'Unnamed'}</span>
                    <span className="truncate text-2xs text-text-muted">
                      {[s.reasons[0]?.label, v.row.assignedto && displayRepName(v.row.assignedto)]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span className="shrink-0 font-display text-lg tabular-nums text-text">{s.score}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-display text-lg text-text">What the model learned</h2>
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-2 text-left text-2xs text-text-muted">
                <th className="px-3.5 py-2 font-medium">Last outcome</th>
                <th className="px-3.5 py-2 font-medium">Attempts</th>
                <th className="px-3.5 py-2 text-right font-medium">Past prospects</th>
                <th className="px-3.5 py-2 text-right font-medium">Later interested</th>
                <th className="px-3.5 py-2 text-right font-medium">Chance</th>
              </tr>
            </thead>
            <tbody>
              {situations.map((s) => (
                <tr key={`${s.outcome}|${s.attempts}`} className="h-10 border-b border-border bg-surface last:border-b-0">
                  <td className="px-3.5 text-text">{outcomeLabel(s.outcome)}</td>
                  <td className="px-3.5 text-text-muted">{ATTEMPT_LABEL[s.attempts]}</td>
                  <td className="px-3.5 text-right tabular-nums text-text">{s.examples}</td>
                  <td className="px-3.5 text-right tabular-nums text-text">{s.becameInterested}</td>
                  <td className="px-3.5 text-right tabular-nums text-text">{Math.round(s.rate * 100)}%</td>
                </tr>
              ))}
              {situations.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3.5 py-3 text-text-muted">
                    No settled call history yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-2xs text-text-subtle">
          Chance is smoothed: a situation with few examples is pulled toward the overall rate, so one lucky
          call can't make it look like a sure thing.
        </p>
      </section>
    </div>
  )
}
