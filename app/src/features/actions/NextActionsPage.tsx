import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/shared/EmptyState'
import { ErrorState } from '../../components/shared/ErrorState'
import { Skeleton } from '../../components/ui/Skeleton'
import { describeReadError } from '../../api/writeError'
import { useAuth } from '../../auth/useAuth'
import type { NextAction } from '../../lib/nextAction'
import { ActionList, DayPlanStrip } from './ActionList'
import { useNextActions, type ActionScope } from './useNextActions'

type Filter = 'due' | 'calls' | 'messages' | 'leads' | 'soon' | 'all'

const FILTERS: { key: Filter; label: string; test: (a: NextAction) => boolean }[] = [
  { key: 'due', label: 'Due now', test: (a) => a.dueIn <= 0 },
  { key: 'calls', label: 'Calls', test: (a) => a.dueIn <= 0 && a.channel === 'call' },
  { key: 'messages', label: 'Messages', test: (a) => a.dueIn <= 0 && a.channel === 'whatsapp' },
  { key: 'leads', label: 'Lead steps', test: (a) => a.source === 'lead' },
  { key: 'soon', label: 'Next 3 days', test: (a) => a.dueIn > 0 && a.dueIn <= 3 },
  { key: 'all', label: 'Everything', test: () => true },
]

const PAGE = 25

/** The full work queue: every next action, ranked, with the words to use. */
export function NextActionsPage() {
  const { role } = useAuth()
  const isManager = role === 'CEO' || role === 'Co-CEO'
  const [scope, setScope] = useState<ActionScope>(isManager ? 'team' : 'mine')
  const [filter, setFilter] = useState<Filter>('due')
  const [shown, setShown] = useState(PAGE)
  const { actions, plan, isLoading, error, refetch } = useNextActions(scope)

  const counts = useMemo(() => {
    const m = new Map<Filter, number>()
    for (const f of FILTERS) m.set(f.key, actions.filter(f.test).length)
    return m
  }, [actions])

  const list = useMemo(() => actions.filter(FILTERS.find((f) => f.key === filter)!.test), [actions, filter])

  if (error) return <ErrorState {...describeReadError(error, 'your actions')} onRetry={refetch} />

  return (
    <div className="flex flex-col gap-5">
      {isManager && (
        <div className="flex gap-2" role="radiogroup" aria-label="Whose actions">
          {(['team', 'mine'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={scope === s}
              onClick={() => {
                setScope(s)
                setShown(PAGE)
              }}
              className={clsx(
                'focus-ring h-8 rounded-sm border px-2.5 text-sm',
                scope === s ? 'border-brand bg-brand/12 text-text' : 'border-border-strong text-text-muted hover:bg-surface-2'
              )}
            >
              {s === 'team' ? 'Whole team' : 'Mine'}
            </button>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[72px] w-full rounded-md" />
          ))}
        </div>
      ) : (
        <DayPlanStrip plan={plan} />
      )}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter actions">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => {
              setFilter(f.key)
              setShown(PAGE)
            }}
            className={clsx(
              'focus-ring h-8 rounded-sm border px-2.5 text-sm tabular-nums',
              filter === f.key ? 'border-brand bg-brand/12 text-text' : 'border-border-strong text-text-muted hover:bg-surface-2'
            )}
          >
            {f.label} {isLoading ? '' : counts.get(f.key)}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-[220px] w-full rounded-md" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <EmptyState message="Nothing here. You're clear for this filter." />
      ) : (
        <>
          <ActionList actions={list.slice(0, shown)} showOwner={scope === 'team'} />
          {list.length > shown && (
            <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
              Show {Math.min(PAGE, list.length - shown)} more of {list.length - shown}
            </Button>
          )}
        </>
      )}
    </div>
  )
}
