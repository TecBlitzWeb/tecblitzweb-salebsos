import type { ProspectScore } from '../../lib/intel'
import { formatCurrency } from '../../lib/format'

/**
 * Shows a prospect's score with every point accounted for. A number nobody can
 * explain is a number nobody should act on.
 */
export function ScoreBreakdown({ score, enoughData }: { score: ProspectScore; enoughData: boolean }) {
  return (
    <section aria-labelledby="score-heading">
      <h3 id="score-heading" className="mb-2 font-display text-lg text-text">
        Priority score
      </h3>
      <div className="flex flex-wrap items-stretch gap-3">
        <div className="flex min-w-[96px] flex-col rounded-md border border-border bg-surface px-3.5 py-2.5">
          <span className="font-display text-2xl text-text">{score.score}</span>
          <span className="text-2xs text-text-muted">out of 100</span>
        </div>
        <div className="flex min-w-[96px] flex-col rounded-md border border-border bg-surface px-3.5 py-2.5">
          <span className="font-display text-2xl text-text">
            {score.alreadyInterested ? '—' : `${Math.round((score.chance ?? 0) * 100)}%`}
          </span>
          <span className="text-2xs text-text-muted">
            {score.alreadyInterested ? 'Already interested' : 'Chance of interest'}
          </span>
        </div>
        {score.expectedValue !== null && (
          // Potential, not revenue: brand at 40% with a dashed border (DESIGN_RULES §4).
          <div className="flex min-w-[120px] flex-col rounded-md border border-dashed border-brand/40 px-3.5 py-2.5">
            <span className="font-display text-2xl text-brand/60">{formatCurrency(score.expectedValue)}</span>
            <span className="text-2xs text-text-muted">Expected value</span>
          </div>
        )}
      </div>

      <ul className="mt-3 flex flex-col gap-1">
        {score.reasons.map((r) => (
          <li key={r.label} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-text-muted">{r.label}</span>
            <span className="shrink-0 tabular-nums text-text">+{r.points}</span>
          </li>
        ))}
      </ul>
      {!enoughData && (
        <p className="mt-2 text-2xs text-text-subtle">
          Not much call history yet, so the chance leans on the overall average. It sharpens as more
          calls are logged.
        </p>
      )}
    </section>
  )
}
