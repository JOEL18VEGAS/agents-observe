// app/server/src/services/office-snapshot.ts
// Folds stored sessions and subagents into the two lists the Office dashboard
// reads: one workspace per project, one entry per session, subagents as children.
import type { OfficeAgentRow, OfficeSessionRow } from '../storage/types'

// A session that crashed mid-turn never records a Stop, so a turn only counts
// as in progress while events keep arriving within this window.
const RUNNING_STALE_MS = 15 * 60 * 1000
const UNASSIGNED_WORKSPACE_ID = 'unassigned'
const TEXT_MAX = 200
const TITLE_MAX = 64

interface OfficeEntry {
  id: string
  title: string
  running: boolean
  updatedAt: number
  parentId: string
  projectionValues: {
    sessionKanban: { request: string; reply: string; done: number; total: number }
  }
}

interface OfficeWorkspace {
  workspaceId: string
  title: string
  path: string
  sessionIds: string[]
}

export interface OfficeSnapshot {
  sessions: { ids: string[]; byId: Record<string, OfficeEntry>; phase: 'ready' }
  workspaces: { items: OfficeWorkspace[]; archivedSessionIds: string[]; phase: 'ready' }
  /** Where each office entry opens in the dashboard; subagents open their session. */
  targets: Record<
    string,
    { sessionId: string; projectId: number | null; projectSlug: string | null }
  >
}

function clip(text: string | null, max: number): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function work(request: string, reply: string) {
  return { sessionKanban: { request, reply, done: 0, total: 0 } }
}

export function buildOfficeSnapshot(
  sessionRows: OfficeSessionRow[],
  agentRows: OfficeAgentRow[],
  now: number,
): OfficeSnapshot {
  const byId: Record<string, OfficeEntry> = {}
  const targets: OfficeSnapshot['targets'] = {}
  const workspaces = new Map<string, OfficeWorkspace>()

  for (const row of sessionRows) {
    const request = clip(row.last_prompt, TEXT_MAX)
    const running =
      row.stopped_at === null &&
      row.last_prompt_ts !== null &&
      row.last_prompt_ts > (row.last_stop_ts ?? 0) &&
      now - row.updated_at < RUNNING_STALE_MS
    byId[row.id] = {
      id: row.id,
      title: row.slug || clip(row.last_prompt, TITLE_MAX),
      running,
      updatedAt: row.updated_at,
      parentId: '',
      projectionValues: work(request, clip(row.last_reply, TEXT_MAX)),
    }
    targets[row.id] = {
      sessionId: row.id,
      projectId: row.project_id,
      projectSlug: row.project_slug,
    }
    const workspaceId = row.project_id === null ? UNASSIGNED_WORKSPACE_ID : String(row.project_id)
    let workspace = workspaces.get(workspaceId)
    if (!workspace) {
      workspace = {
        workspaceId,
        title: row.project_name ?? 'Unassigned',
        path: row.start_cwd ?? '',
        sessionIds: [],
      }
      workspaces.set(workspaceId, workspace)
    }
    workspace.sessionIds.push(row.id)
  }

  for (const row of agentRows) {
    const parent = byId[row.session_id]
    if (!parent) continue
    const id = `${row.session_id}:${row.agent_id}`
    const description = clip(row.description, TEXT_MAX)
    byId[id] = {
      id,
      title: row.name || description || row.agent_type || '',
      running: parent.running && row.stopped === 0,
      updatedAt: row.updated_at,
      parentId: row.session_id,
      projectionValues: work(description, ''),
    }
    targets[id] = targets[row.session_id]
  }

  return {
    sessions: { ids: Object.keys(byId), byId, phase: 'ready' },
    workspaces: { items: [...workspaces.values()], archivedSessionIds: [], phase: 'ready' },
    targets,
  }
}
