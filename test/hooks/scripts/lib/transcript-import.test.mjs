// test/hooks/scripts/lib/transcript-import.test.mjs
import { describe, it, expect } from 'vitest'
import { buildTranscriptEvents } from '../../../../hooks/scripts/lib/transcript-import.mjs'

const at = (seconds) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString()

const transcript = [
  {
    type: 'user',
    timestamp: at(0),
    cwd: '/repo',
    slug: 'calm-otter',
    message: { content: 'fix the bug' },
  },
  {
    type: 'assistant',
    timestamp: at(1),
    message: {
      content: [
        { type: 'text', text: 'Looking.' },
        { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } },
        { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/missing' } },
      ],
    },
  },
  {
    type: 'user',
    timestamp: at(2),
    toolUseResult: { stdout: 'a.txt' },
    message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a.txt' }] },
  },
  {
    type: 'user',
    timestamp: at(3),
    message: {
      content: [{ type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'not found' }],
    },
  },
  { type: 'assistant', timestamp: at(4), message: { content: [{ type: 'text', text: 'Done.' }] } },
  { type: 'user', timestamp: at(5), isMeta: true, message: { content: 'injected reminder' } },
]

describe('buildTranscriptEvents', () => {
  it('replays a main-agent transcript as hook events', async () => {
    const { events, slug } = await buildTranscriptEvents(transcript, { isSubagent: false })

    expect(slug).toBe('calm-otter')
    expect(events.map((e) => e.hookName)).toEqual([
      'UserPromptSubmit',
      'PreToolUse',
      'PreToolUse',
      'PostToolUse',
      'PostToolUseFailure',
      'Stop',
    ])
    expect(events[3].payload).toEqual({
      tool_name: 'Bash',
      tool_input: { command: 'ls' },
      tool_use_id: 't1',
      tool_response: { stdout: 'a.txt' },
    })
    expect(events[4].payload.error).toBe('not found')
    expect(events[5].payload.last_assistant_message).toBe('Done.')
    expect(events[0].cwd).toBe('/repo')
  })

  it('omits prompt and stop events for subagents but reports the final message', async () => {
    const { events, lastMessage } = await buildTranscriptEvents(transcript, { isSubagent: true })

    expect(events.map((e) => e.hookName)).toEqual([
      'PreToolUse',
      'PreToolUse',
      'PostToolUse',
      'PostToolUseFailure',
    ])
    expect(lastMessage).toBe('Done.')
  })
})
