import { supabase } from '../lib/supabase'

export type AiTask = 'draft' | 'plan'

/** A failed AI call. `status` 0 means the request never reached the server. */
export class AiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'AiError'
    this.status = status
  }
}

/**
 * Calls the server-side `/api/ai` function with the signed-in user's token.
 * The browser sends data only; prompts, model and output shape live on the server.
 */
export async function askAi(task: AiTask, input: unknown): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new AiError('Your session expired. Sign in again to use AI.', 401)

  let res: Response
  try {
    res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ task, input }),
    })
  } catch {
    throw new AiError("Couldn't reach the AI service. Check your connection.", 0)
  }

  let body: { text?: string; error?: string } = {}
  try {
    body = await res.json()
  } catch {
    // Non-JSON (e.g. a 404 page when the function isn't deployed).
  }
  if (!res.ok) {
    const message =
      res.status === 404
        ? 'The AI service is not deployed yet (404).'
        : `${body.error ?? 'AI request failed'} (${res.status})`
    throw new AiError(message, res.status)
  }
  if (!body.text) throw new AiError('The AI returned an empty answer. Try again.', res.status)
  return body.text
}
