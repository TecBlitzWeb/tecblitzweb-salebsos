import { useIntelligence } from '../intel/useIntelligence'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/shared/EmptyState'
import { ErrorState } from '../../components/shared/ErrorState'
import { ProspectCardSkeleton } from '../../components/ui/Skeleton'
import { useProspectCounts } from '../../api/counts'
import { useToggleFavourite } from '../../api/prospects'
import { describeWriteError } from '../../api/writeError'
import type { CanonicalOutcome } from '../../api/outcomes'
import { useToast } from '../../components/ui/Toast'
import { LogCallSheet } from '../calls/LogCallSheet'
import { SupabaseError } from '../../lib/queryClient'
import { useAuth } from '../../auth/useAuth'
import { CountStrip } from './CountStrip'
import { ProspectFilterBar } from './ProspectFilterBar'
import { ProspectVirtualList } from './ProspectVirtualList'
import { ProspectDetail } from './ProspectDetail'
import { ProspectSheet } from './ProspectSheet'
import {
  CLEARED_FILTERS,
  DEFAULT_FILTERS,
  hasActiveFilter,
  useProspectList,
  type ProspectFilters,
  type ProspectSort,
  type ProspectView,
} from './useProspectList'

/**
 * Errors are surfaced three different ways (SPEC §7):
 *   401 → auth failure; queryClient already refreshed and signed out if needed
 *   403 → permission denied (Postgres 42501)
 *   anything else → transport/server failure, retryable
 * An RLS denial on read is *not* an error — it arrives as 200 `[]` and shows
 * the empty state. We never render "no data" when the cause was a failure.
 */
function describeError(error: unknown): { message: string; status: number } {
  if (error instanceof SupabaseError) {
    if (error.status === 401) {
      return { message: 'Your session expired. Sign in again to keep working.', status: 401 }
    }
    if (error.status === 403) {
      return {
        message: `You don't have permission to read prospects. Ask a CEO to check your role.`,
        status: 403,
      }
    }
    return { message: `Couldn't load prospects. Check your connection.`, status: error.status }
  }
  return { message: `Couldn't load prospects. Check your connection.`, status: 0 }
}


/*
  The sort is a personal preference, so it survives a reload; filters don't —
  a reload that silently re-hides rows reads as missing data. When the stored
  sort is the default, the shared DEFAULT_FILTERS object itself is returned so
  the `?focus=` identity check below keeps working.
*/
const SORT_KEY = 'prospects-sort'
const SORTS: ProspectSort[] = ['coldest', 'best', 'newest', 'name']

function initialFilters(): ProspectFilters {
  try {
    const stored = localStorage.getItem(SORT_KEY) as ProspectSort | null
    if (stored && stored !== DEFAULT_FILTERS.sort && SORTS.includes(stored)) {
      return { ...DEFAULT_FILTERS, sort: stored }
    }
  } catch {
    // Storage blocked (private mode): fall back to the default sort.
  }
  return DEFAULT_FILTERS
}

function saveSort(sort: ProspectSort) {
  try {
    localStorage.setItem(SORT_KEY, sort)
  } catch {
    // Not worth surfacing: the sort still applies for this visit.
  }
}

export function ProspectsPage() {
  const { repKey } = useAuth()
  const { showToast } = useToast()
  const toggleFavourite = useToggleFavourite()
  const [filters, setFilters] = useState<ProspectFilters>(initialFilters)
  const [selected, setSelected] = useState<ProspectView | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)

  // One LogCallSheet for the whole page — the row icon, the slide-over's two
  // buttons and its empty-timeline action all drive this same instance.
  const [logCall, setLogCall] = useState<{
    prospect: string
    phone: string
    outcome: CanonicalOutcome | null
  } | null>(null)

  function openLogCall(view: ProspectView, outcome?: CanonicalOutcome) {
    setLogCall({
      prospect: view.row.name ?? '',
      phone: view.phones[0] ?? '',
      outcome: outcome ?? null,
    })
  }

  async function onToggleFavourite(view: ProspectView) {
    const next = !view.row.favourite
    try {
      await toggleFavourite.mutateAsync({ id: view.row.id, favourite: next })
    } catch (error) {
      showToast({
        message: describeWriteError(error, next ? 'add this favourite' : 'remove this favourite'),
        tone: 'error',
      })
    }
  }

  const intel = useIntelligence()
  const { views, isLoading, error, refetch } = useProspectList(filters, intel.scores)
  const { counts } = useProspectCounts(repKey)

  /*
    `?focus=<id>` — the command palette's way of saying "open this one".

    Filters reset first. Arriving with a stale filter still applied and finding
    nothing would look exactly like the prospect not existing, and the whole
    point of the shortcut is that the row is known to exist.

    Two effects rather than one because the reset has to land before the row can
    be looked up: `views` is the *filtered* list, so a row hidden by the
    outgoing filters isn't in it yet on this render.
  */
  const [searchParams, setSearchParams] = useSearchParams()
  const focusId = searchParams.get('focus')

  useEffect(() => {
    if (!focusId) return
    setFilters(DEFAULT_FILTERS)
  }, [focusId])

  useEffect(() => {
    // Identity, not a deep compare: the reset above assigns the shared
    // DEFAULT_FILTERS object itself, and every other path through `change`
    // builds a fresh one. So `=== DEFAULT_FILTERS` means precisely "the reset
    // has landed", including when only `sort` differed.
    if (!focusId || filters !== DEFAULT_FILTERS) return
    // Nothing is decided while the data is still arriving — a row that hasn't
    // loaded is not a row that doesn't exist.
    if (isLoading) return

    const match = views.find((v) => v.row.id === focusId)
    if (match) {
      setSelected(match)
    } else {
      // RLS scopes this list, so a real id can legitimately be invisible here.
      // Say so rather than opening nothing and looking broken.
      showToast({ message: `That prospect isn't in your list.`, tone: 'error' })
    }

    // Stripped either way, so a reload or a back-navigation doesn't reopen it.
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('focus')
        return next
      },
      { replace: true }
    )
  }, [focusId, filters, isLoading, views, setSearchParams, showToast])

  const areas = useMemo(() => [...counts.byArea.keys()].sort(), [counts.byArea])

  function change(next: Partial<ProspectFilters>) {
    if (next.sort) saveSort(next.sort)
    setFilters((prev) => ({ ...prev, ...next }))
  }

  const filtersActive = hasActiveFilter(filters)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-text-muted">
          {filtersActive ? (
            <>
              Showing{' '}
              <span className="tabular-nums text-text">{views.length.toLocaleString('en-US')}</span>{' '}
              of <span className="tabular-nums">{counts.all.toLocaleString('en-US')}</span>{' '}
              {counts.all === 1 ? 'prospect' : 'prospects'}
              <span className="ml-1 text-brand">· filtered</span>
            </>
          ) : (
            <>
              <span className="tabular-nums text-text">{counts.all.toLocaleString('en-US')}</span>{' '}
              {counts.all === 1 ? 'prospect' : 'prospects'}
            </>
          )}
        </p>
        <Button size="default" variant="primary" onClick={() => setSheetOpen(true)}>
          <Plus size={16} strokeWidth={1.75} />
          Add prospect
        </Button>
      </div>

      <CountStrip counts={counts} filters={filters} onChange={change} />
      <ProspectFilterBar filters={filters} counts={counts} onChange={change} />

      {error ? (
        <ErrorState {...describeError(error)} onRetry={refetch} />
      ) : isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          {Array.from({ length: 6 }).map((_, i) => (
            <ProspectCardSkeleton key={i} />
          ))}
        </div>
      ) : views.length === 0 ? (
        filtersActive ? (
          <EmptyState
            message="No prospects match these filters."
            action={
              <Button size="default" variant="secondary" onClick={() => change(CLEARED_FILTERS)}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            message="No prospects yet."
            action={
              <Button size="default" variant="primary" onClick={() => setSheetOpen(true)}>
                Add prospect
              </Button>
            }
          />
        )
      ) : (
        <ProspectVirtualList
          views={views}
          onOpen={setSelected}
          onLogCall={openLogCall}
          onToggleFavourite={(v) => void onToggleFavourite(v)}
        />
      )}

      <ProspectDetail view={selected} onClose={() => setSelected(null)} onLogCall={openLogCall} />

      <LogCallSheet
        open={logCall !== null}
        onClose={() => setLogCall(null)}
        defaultProspect={logCall?.prospect ?? ''}
        defaultPhone={logCall?.phone ?? ''}
        defaultOutcome={logCall?.outcome ?? null}
      />
      <ProspectSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        views={views}
        areas={areas}
        onOpenExisting={(v) => {
          setSheetOpen(false)
          setSelected(v)
        }}
      />
    </div>
  )
}
