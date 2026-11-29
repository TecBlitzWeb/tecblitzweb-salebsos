import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import clsx from 'clsx'
import { Button } from '../../components/ui/Button'
import { Skeleton } from '../../components/ui/Skeleton'
import { askAi, AiError } from '../../api/ai'
import { formatListDate } from '../../lib/format'
import { colomboToday } from '../followups/useFollowups'
import { planInput, validatePlan, type AiPlan, type Proposal } from './aiPlan'
import type { ActionItem } from './useActionQueue'
import type { ProspectScore } from '../../lib/intel'

type Decision = 'approved' | 'dismissed'

interface AiPlanPanelProps {
  items: ActionItem[]
  senderName: string
  scoreOf?: (item: ActionItem) => ProspectScore | undefined
  /** Runs the approved proposal. Resolve true when it went through, false to keep it pending. */
  onApprove: (proposal: Proposal) => Promise<boolean>
}

const KIND_META: Record<Proposal['kind'], { chip: string; className: string }> = {
  whatsapp: { chip: 'WhatsApp', className: 'bg-success/12 text-success' },
  call: { chip: 'Call', className: 'bg-brand/12 text-brand' },
  snooze: { chip: 'Move follow-up', className: 'bg-warning/12 text-warning' },
}

function approveLabel(p: Proposal): string {
  if (p.kind === 'whatsapp') return 'Review message'
  if (p.kind === 'call') return 'Log call'
  const [y, m, d] = p.date.split('-').map(Number)
  return `Move to ${formatListDate(new Date(y, m - 1, d))}`
}

/**
 * Human-in-the-loop AI planning. Claude reads the queue and proposes; a proposal
 * does nothing until the person presses its button, and every write goes through
 * the same mutations the rest of the app uses.
 */
export function AiPlanPanel({ items, senderName, scoreOf, onApprove }: AiPlanPanelProps) {
  const [plan, setPlan] = useState<AiPlan | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [decisions, setDecisions] = useState<Record<string, Decision>>({})
  const [busyId, setBusyId] = useState<string | null>(null)

  async function makePlan() {
    setLoading(true)
    setError(null)
    try {
      const today = colomboToday()
      const text = await askAi('plan', planInput(items, today, senderName, scoreOf))
      let raw: unknown = null
      try {
        raw = JSON.parse(text)
      } catch {
        raw = null
      }
      const validated = validatePlan(raw, items, today)
      if (!validated) throw new AiError('The AI returned a plan the app could not read. Try again.', 0)
      setPlan(validated)
      setDecisions({})
    } catch (e) {
      setError(e instanceof AiError ? e.message : "Couldn't make a plan. Try again.")
    } finally {
      setLoading(false)
    }
  }

  async function approve(p: Proposal) {
    setBusyId(p.itemId)
    try {
      const ok = await onApprove(p)
      if (ok) setDecisions((d) => ({ ...d, [p.itemId]: 'approved' }))
    } finally {
      setBusyId(null)
    }
  }

  const pending = plan ? plan.proposals.filter((p) => !decisions[p.itemId]).length : 0

  return (
    <section className="flex flex-col gap-2" aria-labelledby="ai-plan-heading">
      <div className="flex items-center justify-between gap-3">
        <h2 id="ai-plan-heading" className="font-display text-lg text-text">
          AI plan
        </h2>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void makePlan()}
          loading={loading}
          disabled={loading || items.length === 0}
        >
          {!loading && <Sparkles size={16} strokeWidth={1.75} />}
          {plan ? 'Plan again' : 'Plan my day'}
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-danger/30 px-3.5 py-2.5 text-sm text-danger">
          {error}
        </p>
      )}

      {loading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-[88px] w-full rounded-md" />
          ))}
        </div>
      ) : !plan ? (
        <p className="text-sm text-text-muted">
          AI reads your queue and suggests what to do first. Nothing happens until you press a
          suggestion's button.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {plan.summary && <p className="text-base text-text">{plan.summary}</p>}
          <p className="text-2xs text-text-muted">
            {plan.proposals.length === 0
              ? 'No suggestions for this queue.'
              : `${pending} of ${plan.proposals.length} waiting for you.`}
          </p>
          <ul className="flex flex-col gap-2">
            {plan.proposals.map((p) => {
              const decision = decisions[p.itemId]
              const meta = KIND_META[p.kind]
              return (
                <li
                  key={p.itemId}
                  className={clsx(
                    'flex flex-col gap-2 rounded-md border border-border bg-surface px-3.5 py-3',
                    decision && 'opacity-60'
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 truncate text-base font-medium text-text">{p.item.name}</span>
                    <span className={clsx('inline-flex h-5 items-center rounded-sm px-2 text-xs font-medium', meta.className)}>
                      {meta.chip}
                    </span>
                    {decision && (
                      <span className="inline-flex h-5 items-center rounded-sm bg-surface-2 px-2 text-xs font-medium text-text-muted">
                        {decision === 'approved' ? 'Done' : 'Dismissed'}
                      </span>
                    )}
                  </div>
                  {p.reason && <p className="text-sm text-text-muted">{p.reason}</p>}
                  {p.message && (
                    <p className="whitespace-pre-wrap rounded-sm bg-surface-2 px-3 py-2 text-sm text-text">
                      {p.message}
                    </p>
                  )}
                  {!decision && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        onClick={() => void approve(p)}
                        loading={busyId === p.itemId}
                        disabled={busyId !== null}
                      >
                        {approveLabel(p)}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setDecisions((d) => ({ ...d, [p.itemId]: 'dismissed' }))}
                        disabled={busyId === p.itemId}
                      >
                        Dismiss
                      </Button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}
