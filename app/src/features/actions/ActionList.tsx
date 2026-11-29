import { useState } from 'react'
import { StatCard } from '../../components/shared/StatCard'
import { useToast } from '../../components/ui/Toast'
import { useUpdateFollowup } from '../../api/calls'
import { describeWriteError } from '../../api/writeError'
import { formatCurrency } from '../../lib/format'
import type { DayPlan, NextAction } from '../../lib/nextAction'
import { LogCallSheet } from '../calls/LogCallSheet'
import { colomboToday } from '../followups/useFollowups'
import { addDays } from '../dashboard/aiPlan'
import { ProspectDetail } from '../prospects/ProspectDetail'
import { useProspectViews } from '../prospects/useProspectList'
import { ActionCard } from './ActionCard'

/** The day's numbers. Pure arithmetic on the action list and our own history. */
export function DayPlanStrip({ plan }: { plan: DayPlan }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard
        label="Due now"
        value={String(plan.dueNow)}
        hint={`${plan.leadSteps} of these are steps on Interested leads`}
      />
      <StatCard
        label="Calls · messages · tasks"
        value={`${plan.calls} · ${plan.messages} · ${plan.tasks}`}
      />
      <StatCard
        label="Expected new interested"
        value={plan.expectedInterested.toFixed(1)}
        hint="If every due prospect action is done: the sum of each prospect's chance of interest."
      />
      <StatCard
        label="Lead value waiting on you"
        value={formatCurrency(plan.valueInPlay)}
        potential
        hint="Package values of leads with a step due now. Potential, not revenue."
      />
    </div>
  )
}

interface ActionListProps {
  actions: NextAction[]
  showOwner: boolean
}

/** Renders action cards and owns the sheets they open, so every page behaves the same. */
export function ActionList({ actions, showOwner }: ActionListProps) {
  const { showToast } = useToast()
  const updateFollowup = useUpdateFollowup()
  const { views } = useProspectViews()
  const [logTarget, setLogTarget] = useState<NextAction | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)

  const selected = openId ? (views.find((v) => v.row.id === openId) ?? null) : null

  async function snooze(a: NextAction) {
    if (!a.followupCallId) return
    const date = addDays(colomboToday(), 2)
    try {
      await updateFollowup.mutateAsync({ id: a.followupCallId, kind: 'snooze', followup: date })
      showToast({ message: 'Follow-up moved', tone: 'success' })
    } catch (error) {
      showToast({ message: describeWriteError(error, 'move this follow-up'), tone: 'error' })
    }
  }

  return (
    <>
      <ul className="flex flex-col gap-2">
        {actions.map((a) => (
          <li key={a.id}>
            <ActionCard
              action={a}
              showOwner={showOwner}
              onLogResult={setLogTarget}
              onOpen={(x) => x.prospectId && setOpenId(x.prospectId)}
              onSnooze={(x) => void snooze(x)}
            />
          </li>
        ))}
      </ul>

      <ProspectDetail
        view={selected}
        onClose={() => setOpenId(null)}
        onLogCall={(v) => {
          setOpenId(null)
          setLogTarget(actions.find((a) => a.prospectId === v.row.id) ?? null)
        }}
      />

      <LogCallSheet
        open={logTarget !== null}
        onClose={() => setLogTarget(null)}
        defaultProspect={logTarget?.business ?? ''}
        defaultPhone={logTarget?.phones[0] ?? ''}
      />
    </>
  )
}
