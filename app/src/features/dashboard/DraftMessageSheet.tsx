import { useEffect, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'
import clsx from 'clsx'
import { SlideOver } from '../../components/ui/SlideOver'
import { Button } from '../../components/ui/Button'
import { Field, Textarea } from '../../components/ui/Input'
import { Skeleton } from '../../components/ui/Skeleton'
import { askAi, AiError } from '../../api/ai'
import { toPhoneLink } from '../../lib/phone'
import { formatPhone } from '../../lib/format'
import { colomboToday } from '../followups/useFollowups'
import { draftInput } from './aiPlan'
import type { ActionItem } from './useActionQueue'
import type { ProspectScore } from '../../lib/intel'

interface DraftMessageSheetProps {
  item: ActionItem | null
  /** A message already written (e.g. an approved AI proposal). Skips the first AI call. */
  initialText?: string
  senderName: string
  score?: ProspectScore
  onClose: () => void
}

/**
 * Write a WhatsApp message, check it, then open WhatsApp with it filled in.
 * The person always reads and edits the text before anything is sent — the app
 * never sends a message itself.
 */
export function DraftMessageSheet({ item, initialText, senderName, score, onClose }: DraftMessageSheetProps) {
  const [text, setText] = useState('')
  const [aiWritten, setAiWritten] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [phoneIndex, setPhoneIndex] = useState(0)
  const requestId = useRef(0)

  const links = (item?.phones ?? [])
    .map((p) => toPhoneLink(p))
    .filter((l): l is NonNullable<typeof l> => l !== null)
  const link = links[Math.min(phoneIndex, links.length - 1)] ?? null

  async function generate() {
    if (!item) return
    const id = ++requestId.current
    setLoading(true)
    setError(null)
    try {
      const draft = await askAi('draft', draftInput(item, colomboToday(), senderName, score))
      if (id !== requestId.current) return
      setText(draft.trim())
      setAiWritten(true)
    } catch (e) {
      if (id !== requestId.current) return
      setError(e instanceof AiError ? e.message : "Couldn't write a draft. Try again.")
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }

  useEffect(() => {
    if (!item) return
    setPhoneIndex(0)
    setError(null)
    if (initialText) {
      setText(initialText)
      setAiWritten(true)
      setLoading(false)
    } else {
      setText('')
      setAiWritten(false)
      void generate()
    }
    // Any reply still in flight belongs to the previous row: invalidate it.
    const counter = requestId
    return () => {
      counter.current++
    }
    // Regenerate only when a different row is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, initialText])

  function openWhatsApp() {
    if (!link || !text.trim()) return
    window.open(
      `https://wa.me/${link.whatsapp}?text=${encodeURIComponent(text.trim())}`,
      '_blank',
      'noopener,noreferrer'
    )
    onClose()
  }

  return (
    <SlideOver
      open={item !== null}
      onClose={onClose}
      title={
        <div className="flex flex-col gap-0.5">
          <span className="font-display text-lg text-text">Message {item?.name}</span>
          <span className="text-2xs text-text-muted">{item?.reasonLabel}</span>
        </div>
      }
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" onClick={() => void generate()} loading={loading} disabled={loading}>
            {!loading && <Sparkles size={16} strokeWidth={1.75} />}
            {aiWritten ? 'Rewrite with AI' : 'Write with AI'}
          </Button>
          <Button onClick={openWhatsApp} disabled={!link || !text.trim() || loading}>
            Open in WhatsApp
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {links.length > 1 && (
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Send to">
            {links.map((l, i) => (
              <button
                key={l.whatsapp}
                type="button"
                role="radio"
                aria-checked={i === phoneIndex}
                onClick={() => setPhoneIndex(i)}
                className={clsx(
                  'focus-ring h-8 rounded-sm border px-2.5 text-sm transition-colors duration-[120ms]',
                  i === phoneIndex
                    ? 'border-brand bg-brand/12 text-text'
                    : 'border-border-strong text-text-muted hover:bg-surface-2'
                )}
              >
                {formatPhone(l.raw)}
              </button>
            ))}
          </div>
        )}
        {links.length === 0 && (
          <p className="text-sm text-danger">No WhatsApp number on record for this business.</p>
        )}

        {loading && !text ? (
          <div className="flex flex-col gap-2" aria-busy="true">
            <Skeleton className="h-4 w-full rounded-sm" />
            <Skeleton className="h-4 w-11/12 rounded-sm" />
            <Skeleton className="h-4 w-3/5 rounded-sm" />
          </div>
        ) : (
          <Field
            label="Message"
            htmlFor="draft-message"
            hint={aiWritten ? 'Written by AI. Read it and edit before you send.' : undefined}
          >
            <Textarea
              id="draft-message"
              rows={7}
              maxLength={1000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Write your message"
            />
          </Field>
        )}

        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </SlideOver>
  )
}
