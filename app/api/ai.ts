// Vercel function: the only way the app talks to Claude.
//
// - The Anthropic key stays here (env ANTHROPIC_API_KEY); the browser never sees it.
// - Only signed-in staff can call it: the caller's Supabase access token is checked
//   against Supabase Auth before anything is sent to Anthropic.
// - Model, prompts and output shape are fixed on the server. The browser sends data
//   (the work queue), never instructions, so the endpoint can't be used as a general
//   Claude proxy.
// - Claude only drafts text and proposes actions. Nothing it returns is written to the
//   database here; the app validates every proposal and a person approves it.
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@supabase/supabase-js'

const MODEL = 'claude-opus-5-5'
const MAX_BODY_CHARS = 40_000

type Task = 'draft' | 'plan'

const COMPANY =
  'Tecblitz, a Sri Lankan technology company. This sales team sells AVENOR, its website and ' +
  'online-shop product, to local businesses (hotels, salons, garages, restaurants, law firms).'

const SYSTEM: Record<Task, string> = {
  draft: `You write WhatsApp follow-up messages for the sales team at ${COMPANY}
You get one business as JSON: its name, why it is due today, the last call outcome and notes,
the package discussed, and the sender's name.
Write one message the sender can send as-is:
- Under 60 words. Plain text. Calm, exact and warm. No hashtags, no emoji, no exclamation marks.
- No hype words (revolutionary, seamless, cutting-edge, premium, luxury) and no false urgency.
- Use the business name. Refer to the last conversation only if notes are given.
- End with one clear question or next step.
- Plain British English that reads naturally in Sri Lanka. If the notes are in Sinhala, reply in Sinhala.
- Write the company name as Tecblitz.
- Never invent prices, discounts, deadlines or facts that are not in the data.
Output only the message text.`,
  plan: `You plan the day for one person on the sales team at ${COMPANY}
You get today's date and a JSON list of their open work items. Each item has an id.
Each item also has a priority_score (0-100), chance_of_interest_pct and score_reasons that the
app calculated from real call history. Treat those numbers as facts: use them to rank, quote them
in "reason" when useful, and never recalculate or invent numbers.
Choose the 3 to 7 items most worth doing first and propose one action for each:
- "whatsapp": put the full message in "message" (under 60 words, plain text, same rules as a
  careful salesperson: no invented prices or facts).
- "call": put a one-line call opener in "message".
- "snooze": only for items whose "can_snooze" is true. Put a new date in "date"
  (yyyy-MM-dd, 1 to 14 days after today) and leave "message" empty. Use it when the notes say
  the customer asked to be contacted later.
"reason" is one short sentence a manager would accept. Prefer overdue items, interested
customers and higher package values. Only use ids from the input. Use "" for fields that
don't apply. "summary" is at most two sentences on where to focus today.`,
}

const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'actions'],
  properties: {
    summary: { type: 'string' },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'kind', 'reason', 'message', 'date'],
        properties: {
          id: { type: 'string' },
          kind: { type: 'string', enum: ['whatsapp', 'call', 'snooze'] },
          reason: { type: 'string' },
          message: { type: 'string' },
          date: { type: 'string' },
        },
      },
    },
  },
} as const

// Minimal shapes of Vercel's Node request/response, to avoid a types dependency.
interface Req {
  method?: string
  headers: Record<string, string | string[] | undefined>
  body?: unknown
}
interface Res {
  status(code: number): Res
  json(body: unknown): void
  setHeader(name: string, value: string): void
}

function header(req: Req, name: string): string {
  const v = req.headers[name.toLowerCase()]
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '')
}

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })

  // 1. Who is calling? Reject anyone without a valid Supabase session.
  const token = header(req, 'authorization').replace(/^Bearer\s+/i, '')
  const sbUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL
  const sbAnon = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY
  if (!sbUrl || !sbAnon) return res.status(500).json({ error: 'Server not configured (Supabase)' })
  if (!token) return res.status(401).json({ error: 'Sign in to use AI' })
  const sb = createClient(sbUrl, sbAnon, { auth: { persistSession: false } })
  const { data: userData, error: userError } = await sb.auth.getUser(token)
  if (userError || !userData?.user) return res.status(401).json({ error: 'Session expired. Sign in again.' })

  // 2. Validate the request. Only data comes from the browser.
  let body: { task?: unknown; input?: unknown }
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : ((req.body ?? {}) as typeof body)
  } catch {
    return res.status(400).json({ error: 'Invalid JSON' })
  }
  const task = body.task === 'plan' || body.task === 'draft' ? body.task : null
  if (!task) return res.status(400).json({ error: 'Unknown task' })
  const input = JSON.stringify(body.input ?? null)
  if (input === 'null' || input.length > MAX_BODY_CHARS) {
    return res.status(413).json({ error: 'Request too large or empty' })
  }

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return res.status(500).json({ error: 'Server not configured (ANTHROPIC_API_KEY)' })

  // 3. Ask Claude. Server-side fallback reroutes a safety decline instead of failing.
  const client = new Anthropic({ apiKey })
  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: task === 'plan' ? 4000 : 800,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM[task],
      output_config:
        task === 'plan'
          ? { effort: 'medium', format: { type: 'json_schema', schema: PLAN_SCHEMA } }
          : { effort: 'low' },
      messages: [{ role: 'user', content: input }],
    })

    if (response.stop_reason === 'refusal') {
      return res.status(422).json({ error: 'The AI declined this request.' })
    }
    const text = response.content
      .map((b) => (b.type === 'text' ? b.text : ''))
      .join('')
      .trim()
    if (!text) return res.status(502).json({ error: 'Empty AI response' })
    return res.status(200).json({ text })
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      return res.status(429).json({ error: 'AI is busy. Try again in a minute.' })
    }
    if (err instanceof Anthropic.APIError) {
      console.error('anthropic', err.status, err.message)
      return res.status(502).json({ error: `AI request failed (${err.status ?? 'network'})` })
    }
    console.error('ai handler', err)
    return res.status(500).json({ error: 'AI request failed' })
  }
}
