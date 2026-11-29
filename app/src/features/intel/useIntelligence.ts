import { useMemo } from 'react'
import { groupCallsByName, hasOpenFollowup, useCalls } from '../../api/calls'
import { calibrate, scoreProspect, valueCap, type Calibration, type ProspectScore, type ScoreInput } from '../../lib/intel'
import { colomboToday } from '../followups/useFollowups'
import { useProspectViews, type ProspectView } from '../prospects/useProspectList'

/** The earliest open follow-up on a prospect, bucketed against today in Asia/Colombo. */
export function followupState(view: ProspectView, today: string): ScoreInput['followup'] {
  let earliest: string | null = null
  for (const c of view.calls) {
    if (!hasOpenFollowup(c)) continue
    const due = (c.followup ?? '').trim()
    if (!earliest || due < earliest) earliest = due
  }
  if (!earliest) return null
  return earliest < today ? 'overdue' : earliest === today ? 'today' : 'upcoming'
}

export function scoreInput(view: ProspectView, today: string): ScoreInput {
  return {
    callCount: view.callCount,
    latestOutcome: view.latestOutcome,
    daysSinceLastCall: view.daysSinceLastCall,
    packageValue: view.packageValue,
    followup: followupState(view, today),
  }
}

export interface Intelligence {
  calibration: Calibration
  /** Prospect id → score. Every visible prospect has one. */
  scores: Map<string, ProspectScore>
  /** Newest call the person can see (ms), or null. Drives the "no calls logged" alert. */
  lastCallAt: number | null
  isLoading: boolean
  error: unknown
}

/**
 * Scores every prospect the signed-in person can see, using a model learned from
 * the calls they can see. Both inputs are RLS-scoped, so a rep's model is built
 * from their own history and a CEO's from the whole team's.
 */
export function useIntelligence(): Intelligence {
  const calls = useCalls()
  const { views, isLoading, error } = useProspectViews()

  const calibration = useMemo(() => {
    // Every call, including ones whose prospect row was deleted — they still
    // describe what happened, even if there's no one left to call.
    const buckets = [...groupCallsByName(calls.data ?? []).values()]
    return calibrate(buckets)
  }, [calls.data])

  const scores = useMemo(() => {
    const today = colomboToday()
    const maxValue = valueCap(views.map((v) => v.packageValue))
    const map = new Map<string, ProspectScore>()
    for (const v of views) map.set(v.row.id, scoreProspect(scoreInput(v, today), calibration, maxValue))
    return map
  }, [views, calibration])

  const lastCallAt = useMemo(() => {
    let max = 0
    for (const c of calls.data ?? []) {
      const t = Date.parse(c.createdat ?? '')
      if (!Number.isNaN(t) && t > max) max = t
    }
    return max || null
  }, [calls.data])

  return { calibration, scores, lastCallAt, isLoading: isLoading || calls.isLoading, error: error ?? calls.error ?? null }
}
