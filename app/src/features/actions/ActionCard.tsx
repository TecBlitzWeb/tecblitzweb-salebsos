import { useState } from 'react'
import { Check, Copy, MessageCircle, Phone, PlusCircle, CalendarClock } from 'lucide-react'
import clsx from 'clsx'
import { Button } from '../../components/ui/Button'
import { toPhoneLink } from '../../lib/phone'
import { displayRepName } from '../../lib/repKey'
import type { NextAction } from '../../lib/nextAction'

const LINK_BUTTON =
  'focus-ring inline-flex h-9 items-center gap-1.5 rounded-sm px-3 text-base transition-colors duration-[120ms] motion-reduce:transition-none'

function dueLabel(dueIn: number): { text: string; className: string } {
  if (dueIn < 0) return { text: `Overdue ${-dueIn} ${dueIn === -1 ? 'day' : 'days'}`, className: 'text-danger' }
  if (dueIn === 0) return { text: 'Due today', className: 'text-brand' }
  return { text: `In ${dueIn} ${dueIn === 1 ? 'day' : 'days'}`, className: 'text-text-muted' }
}

interface ActionCardProps {
  action: NextAction
  showOwner: boolean
  onLogResult: (a: NextAction) => void
  onOpen?: (a: NextAction) => void
  /** Moves the open follow-up two days out. Only offered when there is one. */
  onSnooze?: (a: NextAction) => void
}

/**
 * One next action: what to do, why, the words to use, and one tap to do it.
 * WhatsApp opens with the message already typed; nothing is ever sent by the app.
 */
export function ActionCard({ action: a, showOwner, onLogResult, onOpen, onSnooze }: ActionCardProps) {
  const [copied, setCopied] = useState(false)
  const link = a.phones.map((p) => toPhoneLink(p)).find((l) => l !== null) ?? null
  const due = dueLabel(a.dueIn)
  const messageFirst = a.channel === 'whatsapp'

  async function copy() {
    try {
      await navigator.clipboard.writeText(a.message)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  const call = link ? (
    <a
      href={`tel:${link.tel}`}
      className={clsx(
        LINK_BUTTON,
        messageFirst ? 'border border-border-strong text-text hover:bg-surface-2' : 'bg-brand text-on-brand hover:bg-brand-hover'
      )}
    >
      <Phone size={16} strokeWidth={1.75} /> Call
    </a>
  ) : null

  const whatsapp = link ? (
    <a
      href={`https://wa.me/${link.whatsapp}?text=${encodeURIComponent(a.message)}`}
      target="_blank"
      rel="noopener noreferrer"
      className={clsx(
        LINK_BUTTON,
        messageFirst ? 'bg-brand text-on-brand hover:bg-brand-hover' : 'border border-border-strong text-text hover:bg-surface-2'
      )}
    >
      <MessageCircle size={16} strokeWidth={1.75} /> WhatsApp
    </a>
  ) : null

  return (
    <article className="flex flex-col gap-3 rounded-md border border-border bg-surface px-3.5 py-3">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-2xs text-text-muted">{a.title}</span>
          <button
            type="button"
            onClick={() => onOpen?.(a)}
            disabled={!onOpen || !a.prospectId}
            className="focus-ring min-w-0 truncate text-left text-lg font-medium text-text enabled:hover:underline disabled:cursor-default"
          >
            {a.business}
          </button>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5 text-2xs">
          <span className={due.className}>{due.text}</span>
          {showOwner && a.owner && <span className="text-text-muted">{displayRepName(a.owner)}</span>}
        </div>
      </header>

      <p className="text-sm text-text-muted">{a.why}</p>

      <div className="flex flex-col gap-2">
        {a.channel !== 'whatsapp' && (
          <p className="text-sm text-text">
            <span className="text-text-muted">Say: </span>
            {a.opener}
          </p>
        )}
        <div className="rounded-sm bg-surface-2 px-3 py-2">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-2xs text-text-muted">
              {a.channel === 'whatsapp' ? 'Message to send' : 'If they don’t answer, send'}
            </span>
            <button
              type="button"
              onClick={() => void copy()}
              className="focus-ring inline-flex items-center gap-1 rounded-sm px-1.5 text-2xs text-text-muted hover:text-text"
              aria-label={`Copy message for ${a.business}`}
            >
              {copied ? <Check size={14} strokeWidth={1.75} /> : <Copy size={14} strokeWidth={1.75} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="whitespace-pre-wrap text-sm text-text">{a.message}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {messageFirst ? (
          <>
            {whatsapp}
            {call}
          </>
        ) : (
          <>
            {call}
            {whatsapp}
          </>
        )}
        {!link && <span className="text-sm text-danger">No dialable number on record</span>}
        <Button variant="secondary" onClick={() => onLogResult(a)}>
          <PlusCircle size={16} strokeWidth={1.75} /> Log result
        </Button>
        {onSnooze && a.followupCallId && (
          <Button variant="ghost" onClick={() => onSnooze(a)}>
            <CalendarClock size={16} strokeWidth={1.75} /> In 2 days
          </Button>
        )}
      </div>

      <p className="text-2xs text-text-subtle">Then: {a.then}</p>
    </article>
  )
}
