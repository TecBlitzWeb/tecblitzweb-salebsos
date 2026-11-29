import { useMemo } from 'react'
import { useAuth } from '../../auth/useAuth'
import { callJoinKey } from '../../api/calls'
import { canonicalRepKey, displayRepName } from '../../lib/repKey'
import {
  dayPlan,
  leadAction,
  prospectAction,
  sortActions,
  type DayPlan,
  type NextAction,
} from '../../lib/nextAction'
import { colomboToday } from '../followups/useFollowups'
import { useIntelligence } from '../intel/useIntelligence'
import { usePipeline } from '../pipeline/usePipeline'
import { useProspectViews } from '../prospects/useProspectList'

export type ActionScope = 'mine' | 'team'

const OPEN_STAGES = new Set(['new', 'pending', 'called'])

/**
 * Every next action for the signed-in person (or the whole team, for managers),
 * from real prospects, calls and leads. All inputs are RLS-scoped reads; nothing
 * here writes or calls an API.
 */
export function useNextActions(scope: ActionScope): {
  actions: NextAction[]
  plan: DayPlan
  isLoading: boolean
  error: unknown
  refetch: () => void
} {
  const { repKey, profile } = useAuth()
  const sender = profile?.name || displayRepName(repKey)
  const { views, isLoading: viewsLoading, error: viewsError, refetch } = useProspectViews()
  const intel = useIntelligence()
  const pipeline = usePipeline(null)

  const actions = useMemo(() => {
    const today = colomboToday()
    const openLeads = [...pipeline.byStage.entries()]
      .filter(([stage]) => OPEN_STAGES.has(stage))
      .flatMap(([, leads]) => leads)
    const openLeadKeys = new Set(openLeads.map((l) => callJoinKey(l.row.biz)))
    const anyLeadKeys = new Set(
      [...pipeline.byStage.values()].flatMap((leads) => leads.map((l) => callJoinKey(l.row.biz)))
    )

    const out: NextAction[] = []

    for (const v of views) {
      const score = intel.scores.get(v.row.id)
      const a = prospectAction(
        {
          id: v.row.id,
          name: v.row.name || 'Unnamed',
          type: v.row.type ?? '',
          area: v.row.area ?? '',
          owner: canonicalRepKey(v.row.assignedto).trim(),
          phones: v.phones,
          calls: v.calls.map((c) => ({
            id: c.id,
            outcome: c.outcome,
            createdat: c.createdat,
            followup: c.followup,
            followupDone: c.followup_done === true,
            notes: c.notes,
          })),
          packageLabel: v.packageLabel,
          packageValue: v.packageValue,
          score: score?.score ?? 50,
          chance: score?.chance ?? null,
        },
        today,
        sender,
        openLeadKeys.has(callJoinKey(v.row.name))
          ? 'open'
          : anyLeadKeys.has(callJoinKey(v.row.name))
            ? 'closed'
            : 'none'
      )
      if (a) out.push(a)
    }

    for (const l of openLeads) {
      const prospectId = l.prospect?.row.id ?? null
      const a = leadAction(
        {
          id: l.row.id,
          biz: l.row.biz || 'Unnamed',
          owner: canonicalRepKey(l.row.rep).trim(),
          phones: l.phones,
          stage: l.stage,
          daysInStage: l.daysInStage,
          mockupUrl: (l.row.mockupUrl ?? '').trim(),
          packageLabel: l.packageLabel,
          packageValue: l.packageValue,
          notes: l.row.callbackNotes || l.row.mockupNotes || l.row.callNotes || '',
          prospectId,
        },
        sender,
        prospectId ? (intel.scores.get(prospectId)?.score ?? null) : null
      )
      if (a) out.push(a)
    }

    const scoped = scope === 'mine' ? out.filter((a) => a.owner === repKey) : out
    return sortActions(scoped)
  }, [views, intel.scores, pipeline.byStage, sender, scope, repKey])

  const plan = useMemo(() => dayPlan(actions, intel.calibration.baseRate), [actions, intel.calibration.baseRate])

  return {
    actions,
    plan,
    isLoading: viewsLoading || intel.isLoading || pipeline.isLoading,
    error: viewsError ?? intel.error ?? pipeline.error ?? null,
    refetch: () => {
      refetch()
      pipeline.refetch()
    },
  }
}
