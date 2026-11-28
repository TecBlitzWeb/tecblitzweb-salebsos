import type { ActionItem } from './useActionQueue'
import type { ProspectScore } from '../../lib/intel'

/**
 * Deterministic side of the AI copilot. Claude only writes text and proposes;
 * everything here — what it is shown, and which of its proposals survive — is plain
 * code that can be read and tested. "Keep deterministic logic deterministic."
 */

export type ProposalKind = 'whatsapp' | 'call' | 'snooze'

export interface Proposal {
  /** The ActionItem id the proposal refers to. */
  itemId: string
  item: ActionItem
  kind: ProposalKind
  reason: string
  message: string
  /** `yyyy-MM-dd`, only for snooze. */
  date: string
}

export interface AiPlan {
  summary: string
  proposals: Proposal[]
}

const MAX_PROPOSALS = 7
const MAX_SNOOZE_DAYS = 14

/** `yyyy-MM-dd` + n days, computed on the calendar date only (no time zone drift). */
export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return t.toISOString().slice(0, 10)
}

function clip(text: string | null | undefined, max: number): string {
  const t = (text ?? '').trim()
  return t.length > max ? `${t.slice(0, max)}…` : t
}

/**
 * What Claude is told about one row. Only facts already on screen; nothing private beyond that.
 * The score and chance are computed by the app (lib/intel) and handed over as facts — the
 * model is told to rank with them, never to recompute them.
 */
export function itemContext(item: ActionItem, score?: ProspectScore) {
  const p = item.prospect
  return {
    priority_score: score?.score ?? null,
    chance_of_interest_pct: score?.chance != null ? Math.round(score.chance * 100) : null,
    expected_value_rs: score?.expectedValue ?? null,
    score_reasons: score?.reasons.map((r) => r.label) ?? [],
    id: item.id,
    business: item.name,
    business_type: clip(p?.row.type, 60),
    area: clip(p?.row.area, 60),
    why_today: item.reasonLabel,
    days_since_last_call: p?.daysSinceLastCall ?? null,
    last_outcome: p?.latestOutcome ?? '',
    last_notes: clip(item.followup?.call.notes ?? p?.latestNote, 500),
    package: p?.packageLabel ?? '',
    package_value_rs: p?.packageValue ?? null,
    has_phone: item.phones.length > 0,
    can_snooze: item.followup !== null,
  }
}

type ScoreLookup = (item: ActionItem) => ProspectScore | undefined

export function planInput(items: ActionItem[], today: string, senderName: string, scoreOf?: ScoreLookup) {
  return { today, sender: senderName, items: items.map((i) => itemContext(i, scoreOf?.(i))) }
}

export function draftInput(item: ActionItem, today: string, senderName: string, score?: ProspectScore) {
  return { today, sender: senderName, ...itemContext(item, score) }
}

/**
 * Never trust model output blindly. A proposal survives only if it points at an item
 * that is really in the queue, uses a known action that is possible for that item,
 * and (for snooze) has a date inside the allowed window. Each item at most once.
 */
export function validatePlan(raw: unknown, items: ActionItem[], today: string): AiPlan | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as { summary?: unknown; actions?: unknown }
  if (!Array.isArray(obj.actions)) return null

  const byId = new Map(items.map((i) => [i.id, i]))
  const latest = addDays(today, MAX_SNOOZE_DAYS)
  const seen = new Set<string>()
  const proposals: Proposal[] = []

  for (const a of obj.actions as Array<Record<string, unknown>>) {
    if (!a || typeof a !== 'object') continue
    const id = typeof a.id === 'string' ? a.id : ''
    const item = byId.get(id)
    if (!item || seen.has(id)) continue
    const kind = a.kind
    if (kind !== 'whatsapp' && kind !== 'call' && kind !== 'snooze') continue
    const message = typeof a.message === 'string' ? a.message.trim().slice(0, 1000) : ''
    const date = typeof a.date === 'string' ? a.date : ''

    if (kind === 'whatsapp' && (!message || item.phones.length === 0)) continue
    if (kind === 'snooze') {
      if (!item.followup) continue
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= today || date > latest) continue
    }

    seen.add(id)
    proposals.push({
      itemId: id,
      item,
      kind,
      reason: typeof a.reason === 'string' ? a.reason.trim().slice(0, 240) : '',
      message: kind === 'snooze' ? '' : message,
      date: kind === 'snooze' ? date : '',
    })
    if (proposals.length >= MAX_PROPOSALS) break
  }

  return {
    summary: typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 400) : '',
    proposals,
  }
}
