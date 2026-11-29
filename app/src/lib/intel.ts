/**
 * Sales intelligence formulas — the deterministic "functions on objects" layer.
 *
 * Rule from the Palantir AIP material this follows: keep deterministic logic
 * deterministic. Every number here is plain arithmetic on rows the signed-in
 * person can already read (RLS-scoped), so it can be checked by hand, and every
 * score carries the reasons that produced it. The AI is handed these numbers;
 * it never computes them.
 *
 * The one learned part is `calibrate()`: instead of guessing how likely a
 * prospect is to become interested, it counts what actually happened to past
 * prospects in the same situation (last outcome × number of attempts).
 */
import type { CallRow } from '../types/db'

export type OutcomeKey =
  | 'none'
  | 'Interested'
  | 'Follow-up needed'
  | 'WhatsApp sent'
  | 'Not interested'
  | 'No answer'
  | 'Other'

export type AttemptBucket = '0' | '1' | '2-3' | '4+'

/** A prospect's situation: what happened last and how many times we've called. */
export interface SituationKey {
  outcome: OutcomeKey
  attempts: AttemptBucket
}

export interface SituationStat extends SituationKey {
  /** Past examples in this situation that had time to play out. */
  examples: number
  /** Of those, how many later said "Interested". */
  becameInterested: number
  /** Smoothed probability (0–1). Pulled toward the overall rate when examples are few. */
  rate: number
}

export interface Calibration {
  situations: Map<string, SituationStat>
  /** Overall rate across every example — the prior. */
  baseRate: number
  totalExamples: number
  /** Below this many examples the model says so instead of pretending. */
  enoughData: boolean
  /** Highest rate among not-yet-interested situations; scales the chance points. */
  bestRate: number
}

/** How long a call needs before we count what happened after it. */
export const SETTLE_DAYS = 14
/** Smoothing weight: a situation needs about this many examples to outweigh the prior. */
const PRIOR_WEIGHT = 10
const MIN_EXAMPLES = 30

const DAY = 86_400_000

const CANONICAL: OutcomeKey[] = ['Interested', 'Follow-up needed', 'WhatsApp sent', 'Not interested', 'No answer']

export function outcomeKey(raw: string | null | undefined): OutcomeKey {
  const t = (raw ?? '').trim().toLowerCase()
  if (!t) return 'Other'
  return CANONICAL.find((c) => c.toLowerCase() === t) ?? 'Other'
}

export function attemptBucket(n: number): AttemptBucket {
  if (n <= 0) return '0'
  if (n === 1) return '1'
  if (n <= 3) return '2-3'
  return '4+'
}

export function situationId(k: SituationKey): string {
  return `${k.outcome}|${k.attempts}`
}

function timeOf(iso: string | null | undefined): number {
  const t = Date.parse(iso ?? '')
  return Number.isNaN(t) ? 0 : t
}

/**
 * Learns P(becomes interested later | situation) from call history.
 *
 * `buckets` = each prospect's calls (any order). For every call that isn't
 * itself "Interested", the situation after that call is an example; it counts
 * as a hit if any *later* call on the same prospect was "Interested". Calls
 * newer than SETTLE_DAYS with nothing after them are skipped — they haven't had
 * time to turn into anything, and counting them would drag every rate down.
 * Prospects never called contribute the "none|0" situation from their first call.
 */
export function calibrate(buckets: CallRow[][], now: number = Date.now()): Calibration {
  const tally = new Map<string, { k: SituationKey; n: number; hit: number }>()
  const bump = (k: SituationKey, hit: boolean) => {
    const id = situationId(k)
    const t = tally.get(id) ?? { k, n: 0, hit: 0 }
    t.n += 1
    if (hit) t.hit += 1
    tally.set(id, t)
  }

  for (const bucket of buckets) {
    if (bucket.length === 0) continue
    const calls = [...bucket].sort((a, b) => timeOf(a.createdat) - timeOf(b.createdat))
    const outcomes = calls.map((c) => outcomeKey(c.outcome))
    // Index of the first "Interested", or -1.
    const firstInterested = outcomes.indexOf('Interested')

    // Before any call: did this prospect ever become interested?
    const firstSettled = now - timeOf(calls[0].createdat) >= SETTLE_DAYS * DAY || calls.length > 1
    if (firstSettled) bump({ outcome: 'none', attempts: '0' }, firstInterested !== -1)

    for (let i = 0; i < calls.length; i++) {
      // Once interested, the prospect is in the pipeline — a different question.
      if (firstInterested !== -1 && i >= firstInterested) break
      const hasLater = i < calls.length - 1
      const settled = hasLater || now - timeOf(calls[i].createdat) >= SETTLE_DAYS * DAY
      if (!settled) continue
      bump({ outcome: outcomes[i], attempts: attemptBucket(i + 1) }, firstInterested > i)
    }
  }

  let total = 0
  let hits = 0
  for (const t of tally.values()) {
    total += t.n
    hits += t.hit
  }
  const baseRate = total > 0 ? hits / total : 0

  const situations = new Map<string, SituationStat>()
  let bestRate = 0
  for (const [id, t] of tally) {
    const rate = (t.hit + PRIOR_WEIGHT * baseRate) / (t.n + PRIOR_WEIGHT)
    situations.set(id, { ...t.k, examples: t.n, becameInterested: t.hit, rate })
    if (rate > bestRate) bestRate = rate
  }

  return { situations, baseRate, totalExamples: total, enoughData: total >= MIN_EXAMPLES, bestRate }
}

/** Looks up a situation, falling back to the same outcome at any attempt count, then the base rate. */
export function chanceFor(cal: Calibration, k: SituationKey): { rate: number; examples: number; exact: boolean } {
  const exact = cal.situations.get(situationId(k))
  if (exact) return { rate: exact.rate, examples: exact.examples, exact: true }
  let n = 0
  let hit = 0
  for (const s of cal.situations.values()) {
    if (s.outcome === k.outcome) {
      n += s.examples
      hit += s.becameInterested
    }
  }
  if (n > 0) return { rate: (hit + PRIOR_WEIGHT * cal.baseRate) / (n + PRIOR_WEIGHT), examples: n, exact: false }
  return { rate: cal.baseRate, examples: 0, exact: false }
}

/* ----------------------------------------------------------------- scoring */

export interface ScoreInput {
  callCount: number
  latestOutcome: string | null
  daysSinceLastCall: number | null
  packageValue: number | null
  /** Open follow-up state, if any. */
  followup: 'overdue' | 'today' | 'upcoming' | null
}

export interface ScoreReason {
  label: string
  points: number
}

export interface ProspectScore {
  /** 0–100. Higher = work this one sooner. */
  score: number
  /** P(becomes interested), 0–1. Null when the prospect is already interested. */
  chance: number | null
  /** How many past prospects the chance is based on. */
  basedOn: number
  /** chance × package value, when both are known. A potential, never revenue. */
  expectedValue: number | null
  alreadyInterested: boolean
  reasons: ScoreReason[]
}

const W_CHANCE = 55
const W_VALUE = 25
const W_URGENCY = 20
/** Used when a prospect has no package yet — middle of the range, said out loud. */
const UNKNOWN_VALUE_SHARE = 0.4
/**
 * A situation is "dead" when it converts at under a quarter of the overall rate on
 * enough examples. Real data, 29 Nov 2026: "Not interested" → 0 of 324 ever came
 * back. Such prospects get no urgency points: chasing them is wasted calls.
 */
const DEAD_FRACTION = 0.25
const DEAD_MIN_EXAMPLES = 20

/**
 * The package value that earns full value points: the 90th percentile of known
 * package values, not the maximum. Real data has two eCommerce rows at Rs 240,000
 * against 357 Landing Pages at Rs 65,000; scaling by the max would squash every
 * normal deal into a few points.
 */
export function valueCap(values: Array<number | null>): number {
  const known = values.filter((v): v is number => typeof v === 'number' && v > 0).sort((a, b) => a - b)
  if (known.length === 0) return 0
  return known[Math.min(known.length - 1, Math.floor(known.length * 0.9))]
}

function urgency(input: ScoreInput): ScoreReason {
  if (input.followup === 'overdue') return { label: 'Follow-up is overdue', points: W_URGENCY }
  if (input.followup === 'today') return { label: 'Follow-up is due today', points: 16 }
  const d = input.daysSinceLastCall
  if (d === null) return { label: 'Never called', points: 8 }
  if (d <= 1) return { label: 'Called in the last day', points: 2 }
  if (d <= 7) return { label: `Last contact ${d} days ago, still warm`, points: 10 }
  if (d <= 21) return { label: `Cooling: last contact ${d} days ago`, points: 14 }
  if (input.followup === 'upcoming') return { label: 'Follow-up booked', points: 4 }
  return { label: `Cold: last contact ${d} days ago`, points: 6 }
}

export function scoreProspect(input: ScoreInput, cal: Calibration, maxPackageValue: number): ProspectScore {
  const reasons: ScoreReason[] = []
  const outcome = input.callCount === 0 ? 'none' : outcomeKey(input.latestOutcome)
  const alreadyInterested = outcome === 'Interested'

  let chance: number | null = null
  let basedOn = 0
  let dead = false
  let chancePts: number
  if (alreadyInterested) {
    chancePts = W_CHANCE
    reasons.push({ label: 'Already said interested: push to close', points: chancePts })
  } else {
    const c = chanceFor(cal, { outcome, attempts: attemptBucket(input.callCount) })
    chance = c.rate
    basedOn = c.examples
    dead = c.examples >= DEAD_MIN_EXAMPLES && c.rate < cal.baseRate * DEAD_FRACTION
    chancePts = cal.bestRate > 0 ? Math.round(W_CHANCE * Math.min(1, c.rate / cal.bestRate)) : 0
    const pct = Math.round(c.rate * 100)
    reasons.push({
      label:
        c.examples > 0
          ? `${pct}% of ${c.examples} similar prospects later said interested`
          : `${pct}% overall interest rate (no similar prospects yet)`,
      points: chancePts,
    })
  }

  const value = input.packageValue
  const valueShare = value && maxPackageValue > 0 ? Math.min(1, value / maxPackageValue) : UNKNOWN_VALUE_SHARE
  const valuePts = Math.round(W_VALUE * valueShare)
  reasons.push({
    label: value ? `Package worth Rs ${value.toLocaleString('en-US')}` : 'No package set yet',
    points: valuePts,
  })

  const u = dead
    ? { label: 'Situation rarely converts: no urgency points', points: 0 }
    : urgency(input)
  reasons.push(u)

  const score = Math.max(0, Math.min(100, chancePts + valuePts + u.points))
  const expectedValue = chance !== null && value ? Math.round(chance * value) : null

  return { score, chance, basedOn, expectedValue, alreadyInterested, reasons }
}
