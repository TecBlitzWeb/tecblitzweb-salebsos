/**
 * Next-best-action engine — the "what do I do now, and what do I say" layer.
 *
 * Fully deterministic (no AI, no network): a playbook of sales rules applied to
 * each prospect's real call history and each lead's pipeline stage. Every action
 * carries why it surfaced, when it's due, the exact words to say or send, and
 * what happens after. Retry gaps reflect what our own data showed (29 Nov 2026):
 * persistence on follow-ups and no-answers pays; "Not interested" never comes back.
 */

export type ActionKind =
  | 'first-call'
  | 'retry-call'
  | 'intro-message'
  | 'follow-up-call'
  | 'nudge-message'
  | 'revive-message'
  | 'chase-whatsapp'
  | 'create-lead'
  | 'send-preview'
  | 'preview-feedback'
  | 'ask-to-close'
  | 'rescue-lead'

export type Channel = 'call' | 'whatsapp' | 'task'

export interface CallFact {
  id: string
  outcome: string | null
  /** ISO timestamp. */
  createdat: string | null
  /** `yyyy-MM-dd`, open only when `followupDone` is false. */
  followup: string | null
  followupDone: boolean
  notes: string | null
}

export interface ProspectFacts {
  id: string
  name: string
  type: string
  area: string
  owner: string
  phones: string[]
  /** Newest first. */
  calls: CallFact[]
  packageLabel: string
  packageValue: number | null
  /** 0–100 from lib/intel. */
  score: number
  /** P(becomes interested), when known. */
  chance: number | null
}

export interface LeadFacts {
  id: string
  biz: string
  owner: string
  phones: string[]
  /** new | pending | called */
  stage: string
  daysInStage: number | null
  mockupUrl: string
  packageLabel: string
  packageValue: number | null
  notes: string
  /** Prospect id when the lead joins one, for opening its panel. */
  prospectId: string | null
}

export interface NextAction {
  /** Stable: `p:<prospectId>` or `l:<leadId>`. */
  id: string
  kind: ActionKind
  channel: Channel
  /** Verb first: "Call back", "Send the preview". */
  title: string
  business: string
  owner: string
  phones: string[]
  /** Why this surfaced, in one line a manager would accept. */
  why: string
  /** Days until due. Negative = overdue, 0 = today. */
  dueIn: number
  /** What to say on the call. */
  opener: string
  /** Ready-to-send WhatsApp text (also offered on call actions as a fallback). */
  message: string
  /** What the playbook does next, so the person knows the plan. */
  then: string
  /** Higher = do sooner. Score plus timing; leads get a stage boost. */
  priority: number
  /** Chance this action leads to an Interested outcome, when known. */
  chance: number | null
  value: number | null
  source: 'prospect' | 'lead'
  prospectId: string | null
  leadId: string | null
  /** Open follow-up call id, when the action is a scheduled follow-up. */
  followupCallId?: string
}

/* ------------------------------------------------------------ playbook */

/** Days to wait after the Nth consecutive no-answer before trying again. */
const NO_ANSWER_GAP = [1, 2, 2, 3, 4]
/** After this many no-answers in a row, switch to a WhatsApp intro. */
const NO_ANSWER_BEFORE_MESSAGE = 3
/** After this many, stop: the data shows little left. */
const NO_ANSWER_GIVE_UP = 7
const WHATSAPP_WAIT_DAYS = 2
/** A follow-up this overdue needs a message to re-open the door, not a cold call. */
const REVIVE_AFTER_DAYS = 30
const FOLLOWUP_DEFAULT_GAP = 3
const PREVIEW_DUE_DAYS = 2
const FEEDBACK_DUE_DAYS = 2
const CLOSE_DUE_DAYS = 3
const LEAD_STALE_DAYS = 14

const DAY = 86_400_000

function dayDiff(fromYmd: string, toYmd: string): number {
  const [a, b, c] = fromYmd.split('-').map(Number)
  const [d, e, f] = toYmd.split('-').map(Number)
  return Math.round((Date.UTC(d, e - 1, f) - Date.UTC(a, b - 1, c)) / DAY)
}

function ymdOf(iso: string | null, tz = 'Asia/Colombo'): string | null {
  const t = Date.parse(iso ?? '')
  if (Number.isNaN(t)) return null
  return new Date(t).toLocaleDateString('en-CA', { timeZone: tz })
}

function norm(outcome: string | null): string {
  return (outcome ?? '').trim().toLowerCase()
}

function firstName(full: string): string {
  return (full.trim().split(/\s+/)[0] || 'the team').replace(/\d+$/, '')
}

/** A short, quotable note — or nothing. Long notes are paraphrased by the person, not pasted. */
function quotable(note: string | null): string {
  const n = (note ?? '').replace(/\s+/g, ' ').trim()
  return n && n.length <= 90 ? n : ''
}

function pkgPhrase(label: string): string {
  const l = label.trim()
  return l ? ` (${l})` : ''
}

/* ------------------------------------------------------------ messages */

export interface MessageContext {
  sender: string
  biz: string
  type: string
  area: string
  pkg: string
  note: string
  mockupUrl: string
}

/**
 * Message templates. Selling points are the ones the TecBlitzWeb site states
 * (clickable preview before paying, two rounds of changes, support after
 * launch). Prices are never quoted — the website publishes none, and the
 * package figure on a prospect is an internal estimate.
 */
export const MESSAGES = {
  intro: (c: MessageContext) =>
    `Hi ${c.biz}, this is ${firstName(c.sender)} from TecBlitzWeb. I tried calling you about a website for ${c.biz}. ` +
    `We make a clickable preview first, so you can see it before paying anything. When is a good time for a quick call?`,
  afterCall: (c: MessageContext) =>
    `Hi, ${firstName(c.sender)} from TecBlitzWeb again. Following up on our chat about a website for ${c.biz}${pkgPhrase(c.pkg)}. ` +
    `Shall I put together a free clickable preview so you can see how it would look?`,
  revive: (c: MessageContext) =>
    `Hi ${c.biz}, it's ${firstName(c.sender)} from TecBlitzWeb. We spoke a while back about a website. ` +
    `We now show a clickable preview before you pay anything. Would you like me to make one for ${c.biz}?`,
  chaseWhatsapp: (c: MessageContext) =>
    `Hi, just checking you saw my message about a website preview for ${c.biz}. Is a quick 5-minute call OK today?`,
  sendPreview: (c: MessageContext) =>
    `Hi! Here's the preview we made for ${c.biz}: ${c.mockupUrl || '[preview link]'} ` +
    `Have a look and tell me what you'd change. Two rounds of changes are included.`,
  feedback: (c: MessageContext) =>
    `Hi, did you get a chance to look at the ${c.biz} preview? I can walk you through it on a quick call. What did you think?`,
  close: (c: MessageContext) =>
    `Hi, ${firstName(c.sender)} here from TecBlitzWeb. Shall we go ahead with the ${c.pkg || 'website'} for ${c.biz}? ` +
    `Once you confirm, we start the build. Two rounds of changes are included and we support you after launch.`,
  rescue: (c: MessageContext) =>
    `Hi, ${firstName(c.sender)} from TecBlitzWeb. I don't want the ${c.biz} website to fall through the cracks. ` +
    `Is anything holding you back? Happy to adjust the plan.`,
}

export const OPENERS = {
  first: (c: MessageContext) =>
    `"Hi, is this ${c.biz}? I'm ${firstName(c.sender)} from TecBlitzWeb. We help ${c.type ? c.type.toLowerCase() + 's' : 'businesses'}` +
    `${c.area ? ' in ' + c.area : ''} get more customers online. Do you have a website at the moment?"`,
  followup: (c: MessageContext) =>
    c.note
      ? `"Hi, ${firstName(c.sender)} from TecBlitzWeb. Last time you mentioned: '${c.note}'. Is now a good time?"`
      : `"Hi, ${firstName(c.sender)} from TecBlitzWeb, following up on our last call about a website for ${c.biz}. Is now a good time?"`,
  afterWhatsapp: (c: MessageContext) =>
    `"Hi, I sent you a WhatsApp about a website preview for ${c.biz}. Did you get a chance to see it?"`,
  feedback: (c: MessageContext) => `"Hi, calling about the ${c.biz} preview. What did you like, and what would you change?"`,
  close: (c: MessageContext) =>
    `"Hi, ${firstName(c.sender)} here. Are you happy to go ahead with the ${c.pkg || 'website'}? I can send the details to start today."`,
}

/* ------------------------------------------------------------ rules */

function base(
  facts: { id: string; name: string; owner: string; phones: string[] },
  source: 'prospect' | 'lead'
) {
  return {
    business: facts.name,
    owner: facts.owner,
    phones: facts.phones,
    source,
  }
}

/**
 * The playbook for a prospect that is not (or no longer) an open lead.
 * Returns null when the right action is "nothing": said not interested, gave
 * up after many no-answers, or already interested and handled as a lead.
 */
/** Whether the business already has a lead: open ones run the lead playbook; won/lost are done. */
export type LeadState = 'open' | 'closed' | 'none'

export function prospectAction(p: ProspectFacts, today: string, sender: string, lead: LeadState): NextAction | null {
  if (lead === 'open') return null
  const latest = p.calls[0]
  const ctx: MessageContext = {
    sender,
    biz: p.name,
    type: p.type,
    area: p.area,
    pkg: p.packageLabel,
    note: quotable(latest?.notes ?? null),
    mockupUrl: '',
  }
  const common = {
    ...base({ id: p.id, name: p.name, owner: p.owner, phones: p.phones }, 'prospect' as const),
    id: `p:${p.id}`,
    chance: p.chance,
    value: p.packageValue,
    prospectId: p.id,
    leadId: null,
  }
  const timing = (dueIn: number) => p.score + (dueIn <= 0 ? 10 + Math.min(-dueIn, 10) : -dueIn * 6)

  if (!latest) {
    return {
      ...common,
      kind: 'first-call',
      channel: 'call',
      title: 'Make the first call',
      why: 'Never called. First calls convert best of any situation.',
      dueIn: 0,
      opener: OPENERS.first(ctx),
      message: MESSAGES.intro(ctx),
      then: 'No answer → try again tomorrow. Interested → log it to create the lead.',
      priority: timing(0),
    }
  }

  const outcome = norm(latest.outcome)
  const lastDay = ymdOf(latest.createdat) ?? today
  const since = Math.max(0, dayDiff(lastDay, today))

  if (outcome === 'not interested') return null

  if (outcome === 'interested') {
    // A won or lost lead already answered this; don't ask to start it again.
    if (lead === 'closed') return null
    return {
      ...common,
      kind: 'create-lead',
      channel: 'task',
      title: 'Start the lead and send a preview',
      why: `Said interested ${since === 0 ? 'today' : since + ' days ago'} but no open lead exists.`,
      dueIn: Math.min(0, PREVIEW_DUE_DAYS - since),
      opener: OPENERS.followup(ctx),
      message: MESSAGES.afterCall(ctx),
      then: 'Log the call as Interested so it lands in Interested Leads, then send the preview.',
      priority: timing(Math.min(0, PREVIEW_DUE_DAYS - since)) + 15,
    }
  }

  if (outcome === 'no answer') {
    let streak = 0
    for (const c of p.calls) {
      if (norm(c.outcome) === 'no answer') streak++
      else break
    }
    if (streak >= NO_ANSWER_GIVE_UP) return null
    const gap = NO_ANSWER_GAP[Math.min(streak - 1, NO_ANSWER_GAP.length - 1)]
    const dueIn = gap - since
    if (streak >= NO_ANSWER_BEFORE_MESSAGE && !p.calls.some((c) => norm(c.outcome) === 'whatsapp sent')) {
      return {
        ...common,
        kind: 'intro-message',
        channel: 'whatsapp',
        title: 'Send a WhatsApp intro',
        why: `${streak} calls in a row went unanswered. A message gets seen when calls don't.`,
        dueIn: Math.min(dueIn, 0),
        opener: OPENERS.afterWhatsapp(ctx),
        message: MESSAGES.intro(ctx),
        then: `Call again in ${WHATSAPP_WAIT_DAYS} days if there's no reply.`,
        priority: timing(Math.min(dueIn, 0)),
      }
    }
    return {
      ...common,
      kind: 'retry-call',
      channel: 'call',
      title: 'Try calling again',
      why: `No answer ${streak === 1 ? 'last time' : streak + ' times in a row'}. Retry ${gap === 1 ? 'next day' : 'after ' + gap + ' days'}.`,
      dueIn,
      opener: OPENERS.first(ctx),
      message: MESSAGES.intro(ctx),
      then:
        streak + 1 >= NO_ANSWER_BEFORE_MESSAGE
          ? 'If no answer again → send the WhatsApp intro.'
          : 'If no answer again → retry with a longer gap.',
      priority: timing(dueIn),
    }
  }

  if (outcome === 'whatsapp sent') {
    const dueIn = WHATSAPP_WAIT_DAYS - since
    return {
      ...common,
      kind: 'chase-whatsapp',
      channel: 'call',
      title: 'Call about your WhatsApp',
      why: `WhatsApp sent ${since === 0 ? 'today' : since + ' days ago'}. A call ${WHATSAPP_WAIT_DAYS} days later turns reads into replies.`,
      dueIn,
      opener: OPENERS.afterWhatsapp(ctx),
      message: MESSAGES.chaseWhatsapp(ctx),
      then: 'No answer → send the short reminder message below.',
      priority: timing(dueIn),
    }
  }

  // Follow-up needed (or any other outcome): use the open follow-up date if there is one.
  const open = p.calls.find((c) => !c.followupDone && (c.followup ?? '').trim())
  const dueDay = open?.followup?.trim() ?? null
  const dueIn = dueDay ? dayDiff(today, dueDay) : FOLLOWUP_DEFAULT_GAP - since
  const overdue = -dueIn

  if (overdue > REVIVE_AFTER_DAYS) {
    return {
      ...common,
      kind: 'revive-message',
      channel: 'whatsapp',
      title: 'Re-open with a message',
      why: `Follow-up is ${overdue} days overdue. A cold call now feels random; a message re-opens the door.`,
      dueIn,
      opener: OPENERS.followup(ctx),
      message: MESSAGES.revive(ctx),
      then: 'Reply → call the same day. No reply in 3 days → one call, then let it go.',
      priority: timing(dueIn),
      followupCallId: open?.id,
    }
  }
  return {
    ...common,
    kind: overdue >= 3 ? 'nudge-message' : 'follow-up-call',
    channel: overdue >= 3 ? 'whatsapp' : 'call',
    title: overdue >= 3 ? 'Message, then call back' : 'Call back as promised',
    why:
      dueIn < 0
        ? `Follow-up was due ${overdue} ${overdue === 1 ? 'day' : 'days'} ago.`
        : dueIn === 0
          ? 'Follow-up is due today.'
          : `Follow-up due in ${dueIn} ${dueIn === 1 ? 'day' : 'days'}.`,
    dueIn,
    opener: OPENERS.followup(ctx),
    message: MESSAGES.afterCall(ctx),
    then: 'Interested → log it. Not now → book the next follow-up date.',
    priority: timing(dueIn),
    followupCallId: open?.id,
  }
}

/** The playbook for an open Interested lead: preview → feedback → close. Money is here. */
export function leadAction(l: LeadFacts, sender: string, prospectScore: number | null): NextAction | null {
  const days = l.daysInStage ?? 0
  const ctx: MessageContext = {
    sender,
    biz: l.biz,
    type: '',
    area: '',
    pkg: l.packageLabel,
    note: quotable(l.notes),
    mockupUrl: l.mockupUrl,
  }
  const common = {
    ...base({ id: l.id, name: l.biz, owner: l.owner, phones: l.phones }, 'lead' as const),
    id: `l:${l.id}`,
    chance: null,
    value: l.packageValue,
    prospectId: l.prospectId,
    leadId: l.id,
  }
  // Leads sit above prospects: they are the closest thing to money we have.
  const basePriority = 60 + Math.round(Math.min(1, (l.packageValue ?? 60000) / 120000) * 20)
  const timing = (dueIn: number) => basePriority + (dueIn <= 0 ? 10 + Math.min(-dueIn, 15) : -dueIn * 6)

  if (days >= LEAD_STALE_DAYS && l.stage !== 'new') {
    return {
      ...common,
      kind: 'rescue-lead',
      channel: 'whatsapp',
      title: 'Rescue this lead',
      why: `${days} days at "${l.stage === 'pending' ? 'Mockup sent' : 'Callback'}" with no movement. Leads this old usually go cold.`,
      dueIn: -(days - LEAD_STALE_DAYS),
      opener: OPENERS.close(ctx),
      message: MESSAGES.rescue(ctx),
      then: 'Reply → close it. No reply in 3 days → mark Lost and move on.',
      priority: timing(-(days - LEAD_STALE_DAYS)) + 5,
    }
  }

  if (l.stage === 'new') {
    const dueIn = PREVIEW_DUE_DAYS - days
    return {
      ...common,
      kind: 'send-preview',
      channel: 'whatsapp',
      title: 'Send the preview',
      why: `Interested ${days === 0 ? 'today' : days + ' days ago'}. A preview within ${PREVIEW_DUE_DAYS} days keeps the interest warm.`,
      dueIn,
      opener: OPENERS.feedback(ctx),
      message: MESSAGES.sendPreview(ctx),
      then: `Then call for feedback ${FEEDBACK_DUE_DAYS} days later.`,
      priority: timing(dueIn) + (prospectScore ? Math.round(prospectScore / 20) : 0),
    }
  }
  if (l.stage === 'pending') {
    const dueIn = FEEDBACK_DUE_DAYS - days
    return {
      ...common,
      kind: 'preview-feedback',
      channel: 'call',
      title: 'Call for preview feedback',
      why: `Preview sent ${days === 0 ? 'today' : days + ' days ago'}. Ask what they'd change while it's fresh.`,
      dueIn,
      opener: OPENERS.feedback(ctx),
      message: MESSAGES.feedback(ctx),
      then: 'Happy → ask to go ahead. Changes → note them, update the preview.',
      priority: timing(dueIn),
    }
  }
  if (l.stage === 'called') {
    const dueIn = CLOSE_DUE_DAYS - days
    return {
      ...common,
      kind: 'ask-to-close',
      channel: 'call',
      title: 'Ask for the go-ahead',
      why: `Callback done ${days === 0 ? 'today' : days + ' days ago'}. Most leads stall here: asking is the missing step.`,
      dueIn,
      opener: OPENERS.close(ctx),
      message: MESSAGES.close(ctx),
      then: 'Yes → mark Won with the real value. No → mark Lost with the reason.',
      priority: timing(dueIn) + 10,
    }
  }
  return null
}

/* ------------------------------------------------------------ day plan */

export interface DayPlan {
  dueNow: number
  calls: number
  messages: number
  /** Non-contact steps, like starting a lead. */
  tasks: number
  leadSteps: number
  /** Σ chance over due prospect actions — expected new Interested if all are done. */
  expectedInterested: number
  /** ⌈1 / base rate⌉ — honest calls-per-interested from our own history. */
  callsPerInterested: number | null
  /** Sum of package values across due lead steps (potential, not revenue). */
  valueInPlay: number
}

export function dayPlan(actions: NextAction[], baseRate: number): DayPlan {
  const due = actions.filter((a) => a.dueIn <= 0)
  return {
    dueNow: due.length,
    calls: due.filter((a) => a.channel === 'call').length,
    messages: due.filter((a) => a.channel === 'whatsapp').length,
    tasks: due.filter((a) => a.channel === 'task').length,
    leadSteps: due.filter((a) => a.source === 'lead').length,
    expectedInterested: due.reduce((s, a) => s + (a.chance ?? 0), 0),
    callsPerInterested: baseRate > 0 ? Math.ceil(1 / baseRate) : null,
    valueInPlay: due.filter((a) => a.source === 'lead').reduce((s, a) => s + (a.value ?? 0), 0),
  }
}

export function sortActions(actions: NextAction[]): NextAction[] {
  return [...actions].sort((a, b) => b.priority - a.priority || a.dueIn - b.dueIn)
}

/**
 * The top `n` actions, at most `perKind` of any one kind, so Today shows a mix
 * (a call, a message, a lead step) instead of five of the same. Falls back to
 * plain rank order when there aren't enough kinds to fill the slots.
 */
export function pickDiverse(sorted: NextAction[], n: number, perKind = 2): NextAction[] {
  const picked: NextAction[] = []
  const perKindCount = new Map<ActionKind, number>()
  for (const a of sorted) {
    if (picked.length >= n) break
    const c = perKindCount.get(a.kind) ?? 0
    if (c >= perKind) continue
    perKindCount.set(a.kind, c + 1)
    picked.push(a)
  }
  for (const a of sorted) {
    if (picked.length >= n) break
    if (!picked.includes(a)) picked.push(a)
  }
  return picked.sort((x, y) => y.priority - x.priority)
}
