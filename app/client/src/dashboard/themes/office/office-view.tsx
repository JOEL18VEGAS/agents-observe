import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api-client'
import type { OfficeSnapshot } from '@/lib/api-client'
import { useUIStore } from '@/stores/ui-store'
import { createOfficeStore, mountOffice } from './office-plugin'
import type { MountedOffice } from './office-plugin'

const DAY_MS = 86_400_000
const POLL_MS = 3000
const WINDOW_STORAGE_KEY = 'agents-observe-office-window'
const WINDOWS = [
  { id: '1d', label: 'Last 24 hours', ms: DAY_MS },
  { id: '7d', label: 'Last 7 days', ms: 7 * DAY_MS },
  { id: '30d', label: 'Last 30 days', ms: 30 * DAY_MS },
  { id: 'all', label: 'All time', ms: null },
] as const
const DEFAULT_WINDOW_ID = '7d'

// The office page is styled with its original host's tokens; these map them
// onto the dashboard theme so it follows light and dark mode.
const OFFICE_TOKENS = {
  '--dsw-alias-bg-base': 'var(--background)',
  '--dsw-alias-bg-layer-1': 'var(--card)',
  '--dsw-alias-bg-layer-2': 'var(--popover)',
  '--dsw-alias-bg-mask-1': 'rgba(0, 0, 0, 0.5)',
  '--dsw-alias-label-primary': 'var(--foreground)',
  '--dsw-alias-label-secondary': 'var(--muted-foreground)',
  '--dsw-alias-label-tertiary': 'var(--muted-foreground)',
  '--dsw-alias-label-dimmed': 'var(--muted-foreground)',
  '--dsw-alias-border-l1': 'var(--border)',
  '--dsw-alias-border-l2': 'var(--border)',
  '--dsw-alias-border-l3': 'var(--border)',
  '--dsw-alias-interactive-bg-hover': 'var(--accent)',
  '--dsw-alias-interactive-bg-active': 'var(--accent)',
  '--dsw-alias-brand-primary': 'var(--primary)',
  '--dsw-alias-state-business-primary': 'var(--primary)',
  '--dsw-alias-state-warn-primary': 'var(--destructive)',
  '--dsw-alias-state-idle-primary': 'var(--muted-foreground)',
  '--dsw-radius-sm': 'var(--radius-sm)',
  '--dsw-radius-md': 'var(--radius-md)',
  '--dsw-radius-lg': 'var(--radius-lg)',
} as CSSProperties

const PENDING_SESSIONS = { ids: [], byId: {}, phase: 'pending' }
const PENDING_WORKSPACES = { items: [], archivedSessionIds: [], phase: 'pending' }

/**
 * Pixel office: every project is a floor of the tower, every session an
 * office, every subagent a desk. Lit windows are sessions mid-turn; clicking
 * a person opens that session in the dashboard.
 */
export function OfficeView() {
  const [windowId, setWindowId] = useState(
    () => localStorage.getItem(WINDOW_STORAGE_KEY) ?? DEFAULT_WINDOW_ID,
  )
  const activeWindow = WINDOWS.find((w) => w.id === windowId) ?? WINDOWS[1]

  const { data, error } = useQuery({
    queryKey: ['office-snapshot', activeWindow.id],
    queryFn: () =>
      api.getOfficeSnapshot(activeWindow.ms === null ? 0 : Date.now() - activeWindow.ms),
    refetchInterval: POLL_MS,
  })

  const stores = useMemo(
    () => ({
      sessions: createOfficeStore<unknown>(PENDING_SESSIONS),
      workspaces: createOfficeStore<unknown>(PENDING_WORKSPACES),
      targets: { current: {} as OfficeSnapshot['targets'] },
    }),
    [],
  )

  useEffect(() => {
    if (!data) return
    stores.targets.current = data.targets
    stores.workspaces.set(data.workspaces)
    stores.sessions.set(data.sessions)
  }, [data, stores])

  const [office, setOffice] = useState<MountedOffice | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    let mounted: MountedOffice | null = null
    let cancelled = false
    mountOffice({
      sessions: { list: stores.sessions },
      workspaces: { list: stores.workspaces },
      uiWorkspace: {
        openSession(id) {
          const target = stores.targets.current[id]
          if (!target) return
          useUIStore.getState().openSession(target.projectId, target.projectSlug, target.sessionId)
        },
      },
    })
      .then((result) => {
        if (cancelled) return result.dispose()
        mounted = result
        setOffice(result)
      })
      .catch((err: unknown) => setLoadError(err instanceof Error ? err.message : String(err)))
    return () => {
      cancelled = true
      mounted?.dispose()
    }
  }, [stores])

  const failure = loadError ?? (error instanceof Error ? error.message : null)

  return (
    <div className="h-full flex flex-col" style={OFFICE_TOKENS}>
      <div className="px-4 py-1.5 border-b border-border flex items-center gap-2 text-xs text-muted-foreground">
        <span>Sessions active in</span>
        <select
          className="h-6 rounded-md border border-input bg-transparent px-1 text-xs text-foreground outline-none"
          value={activeWindow.id}
          onChange={(e) => {
            localStorage.setItem(WINDOW_STORAGE_KEY, e.target.value)
            setWindowId(e.target.value)
          }}
        >
          {WINDOWS.map((w) => (
            <option key={w.id} value={w.id}>
              {w.label}
            </option>
          ))}
        </select>
        {failure && <span className="text-destructive">{failure}</span>}
      </div>
      <div className="flex-1 min-h-0">{office && <office.Page ctx={office.ctx} />}</div>
    </div>
  )
}
