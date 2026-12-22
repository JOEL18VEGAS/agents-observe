import { describe, expect, test } from 'vitest'
import { buildOfficeSnapshot } from './office-snapshot'
import type { OfficeAgentRow, OfficeSessionRow } from '../storage/types'

const NOW = 1_000_000_000

function session(patch: Partial<OfficeSessionRow>): OfficeSessionRow {
  return {
    id: 's1',
    slug: 'Fix login',
    project_id: 7,
    project_slug: 'web',
    project_name: 'Web',
    start_cwd: '/work/web',
    stopped_at: null,
    updated_at: NOW - 1000,
    last_prompt: 'fix   the login\nbug',
    last_prompt_ts: NOW - 5000,
    last_reply: 'Done.',
    last_stop_ts: NOW - 9000,
    ...patch,
  }
}

function agent(patch: Partial<OfficeAgentRow>): OfficeAgentRow {
  return {
    session_id: 's1',
    agent_id: 'a1',
    name: null,
    description: 'Search the codebase',
    agent_type: 'Explore',
    updated_at: NOW - 2000,
    stopped: 0,
    ...patch,
  }
}

describe('buildOfficeSnapshot', () => {
  test('groups sessions into one workspace per project', () => {
    const snapshot = buildOfficeSnapshot(
      [
        session({}),
        session({ id: 's2' }),
        session({ id: 's3', project_id: null, project_name: null }),
      ],
      [],
      NOW,
    )
    expect(snapshot.workspaces.items).toEqual([
      { workspaceId: '7', title: 'Web', path: '/work/web', sessionIds: ['s1', 's2'] },
      { workspaceId: 'unassigned', title: 'Unassigned', path: '/work/web', sessionIds: ['s3'] },
    ])
    expect(snapshot.targets.s1).toEqual({ sessionId: 's1', projectId: 7, projectSlug: 'web' })
  })

  test('a session is running while its last prompt has no later Stop', () => {
    const running = buildOfficeSnapshot([session({})], [], NOW).sessions.byId.s1
    expect(running.running).toBe(true)
    expect(running.projectionValues.sessionKanban.request).toBe('fix the login bug')

    const answered = session({ last_stop_ts: NOW - 1000 })
    expect(buildOfficeSnapshot([answered], [], NOW).sessions.byId.s1.running).toBe(false)

    const ended = session({ stopped_at: NOW - 500 })
    expect(buildOfficeSnapshot([ended], [], NOW).sessions.byId.s1.running).toBe(false)

    const stale = session({ updated_at: NOW - 60 * 60 * 1000 })
    expect(buildOfficeSnapshot([stale], [], NOW).sessions.byId.s1.running).toBe(false)
  })

  test('titles fall back to the last prompt when the session has no name', () => {
    const snapshot = buildOfficeSnapshot([session({ slug: null })], [], NOW)
    expect(snapshot.sessions.byId.s1.title).toBe('fix the login bug')
  })

  test('subagents become children that open their session', () => {
    const snapshot = buildOfficeSnapshot(
      [session({})],
      [agent({}), agent({ agent_id: 'a2', stopped: 1 }), agent({ session_id: 'gone' })],
      NOW,
    )
    expect(snapshot.sessions.ids).toEqual(['s1', 's1:a1', 's1:a2'])
    expect(snapshot.sessions.byId['s1:a1']).toMatchObject({
      title: 'Search the codebase',
      parentId: 's1',
      running: true,
    })
    expect(snapshot.sessions.byId['s1:a2'].running).toBe(false)
    expect(snapshot.targets['s1:a1']).toBe(snapshot.targets.s1)
  })
})
