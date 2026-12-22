// hooks/scripts/lib/transcript-import.mjs
// Backfills Claude Code sessions that predate the plugin (or were recorded
// on a machine where it was not running) by replaying their transcript
// jsonl files as the hook events Claude Code would have emitted live.
// Runs in the background after every server start. Node.js built-ins only.

import {
  createReadStream,
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createInterface } from 'node:readline'
import { basename, join } from 'node:path'
import { getJson, postJson } from './http.mjs'
import { stripLargeImageData } from './hooks.mjs'

// A transcript touched this recently may belong to a running session, so
// it is imported without the closing SessionEnd.
const ACTIVE_WINDOW_MS = 10 * 60 * 1000

function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block?.type === 'text')
    .map((block) => block.text)
    .join('\n')
}

async function* readEntries(file) {
  const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity })
  for await (const line of lines) {
    if (!line.trim()) continue
    try {
      yield JSON.parse(line)
    } catch {
      // A transcript can end in a partially written line.
    }
  }
}

/**
 * Convert transcript entries into hook events for a single agent.
 * Subagent transcripts yield no UserPromptSubmit/Stop: Claude Code only
 * fires those for the main agent.
 *
 * @param {AsyncIterable<object>|Iterable<object>} entries
 * @param {{ isSubagent: boolean }} options
 * @returns {Promise<{ events: object[], slug: string|null, lastMessage: string|null }>}
 */
export async function buildTranscriptEvents(entries, { isSubagent }) {
  const events = []
  const toolCalls = new Map()
  let slug = null
  let cwd = null
  let pendingStop = null
  const flushStop = () => {
    if (pendingStop && !isSubagent) events.push(pendingStop)
    pendingStop = null
  }

  for await (const entry of entries) {
    const ts = Date.parse(entry.timestamp)
    if (Number.isNaN(ts)) continue
    if (entry.isSidechain && !isSubagent) continue
    slug ??= entry.slug ?? null
    cwd = entry.cwd ?? cwd
    const push = (hookName, payload) => events.push({ hookName, ts, cwd, payload })

    if (entry.type === 'system' && entry.subtype === 'compact_boundary') {
      push('PreCompact', { trigger: entry.compactMetadata?.trigger ?? null })
    } else if (entry.type === 'assistant') {
      const content = Array.isArray(entry.message?.content) ? entry.message.content : []
      for (const block of content) {
        if (block?.type !== 'tool_use') continue
        toolCalls.set(block.id, block)
        push('PreToolUse', {
          tool_name: block.name,
          tool_input: block.input,
          tool_use_id: block.id,
        })
      }
      const text = textOf(content)
      if (text) {
        pendingStop = { hookName: 'Stop', ts, cwd, payload: { last_assistant_message: text } }
      }
    } else if (entry.type === 'user' && !entry.isMeta && !entry.isCompactSummary) {
      const content = entry.message?.content
      const results = Array.isArray(content)
        ? content.filter((block) => block?.type === 'tool_result')
        : []
      for (const result of results) {
        const call = toolCalls.get(result.tool_use_id)
        const base = {
          tool_name: call?.name ?? 'unknown',
          tool_input: call?.input ?? null,
          tool_use_id: result.tool_use_id,
        }
        if (result.is_error) {
          push('PostToolUseFailure', { ...base, error: textOf(result.content) })
        } else {
          push('PostToolUse', { ...base, tool_response: entry.toolUseResult ?? result.content })
        }
      }
      const prompt = results.length ? '' : textOf(content)
      if (prompt && !isSubagent) {
        flushStop()
        push('UserPromptSubmit', { prompt })
      }
    }
  }

  const lastMessage = pendingStop?.payload.last_assistant_message ?? null
  flushStop()
  return { events, slug, lastMessage }
}

async function buildSessionEvents(file, sessionId) {
  const main = await buildTranscriptEvents(readEntries(file), { isSubagent: false })
  if (!main.events.length) return { events: [], slug: null }

  const events = main.events.map((event) => ({ ...event, agentId: sessionId }))
  const first = main.events[0]
  const last = main.events.at(-1)
  events.push({
    hookName: 'SessionStart',
    ts: first.ts - 1,
    cwd: first.cwd,
    agentId: sessionId,
    payload: { source: 'startup' },
    flags: { resolveProject: true },
  })
  if (Date.now() - statSync(file).mtimeMs > ACTIVE_WINDOW_MS) {
    events.push({
      hookName: 'SessionEnd',
      ts: last.ts + 1,
      cwd: last.cwd,
      agentId: sessionId,
      payload: { reason: 'imported' },
      flags: { stopsSession: true },
    })
  }

  const subagentsDir = join(file.slice(0, -'.jsonl'.length), 'subagents')
  const subagentFiles = existsSync(subagentsDir)
    ? readdirSync(subagentsDir).filter((name) => name.endsWith('.jsonl'))
    : []
  for (const name of subagentFiles) {
    const subagentPath = join(subagentsDir, name)
    const agentId = basename(name, '.jsonl').replace(/^agent-/, '')
    const metaPath = subagentPath.replace(/\.jsonl$/, '.meta.json')
    const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : {}
    const sub = await buildTranscriptEvents(readEntries(subagentPath), { isSubagent: true })
    if (!sub.events.length) continue

    const identity = { agent_id: agentId, agent_type: meta.agentType ?? null }
    const agentMeta = {
      name: meta.description ?? null,
      description: meta.description ?? null,
      type: meta.agentType ?? null,
    }
    const subFirst = sub.events[0]
    const subLast = sub.events.at(-1)
    events.push({
      hookName: 'SubagentStart',
      ts: subFirst.ts - 1,
      cwd: subFirst.cwd,
      agentId,
      agentMeta,
      payload: identity,
    })
    for (const event of sub.events) {
      events.push({ ...event, agentId, agentMeta, payload: { ...event.payload, ...identity } })
    }
    events.push({
      hookName: 'SubagentStop',
      ts: subLast.ts + 1,
      cwd: subLast.cwd,
      agentId,
      agentMeta,
      payload: {
        ...identity,
        agent_transcript_path: subagentPath,
        last_assistant_message: sub.lastMessage,
      },
    })
  }

  events.sort((a, b) => a.ts - b.ts)
  return { events, slug: main.slug }
}

async function importSession(config, log, file, sessionId) {
  const { events, slug } = await buildSessionEvents(file, sessionId)
  for (const event of events) {
    const session = { transcriptPath: file }
    if (event.cwd) session.startCwd = event.cwd
    if (slug) session.slug = slug
    const payload = {
      session_id: sessionId,
      hook_event_name: event.hookName,
      cwd: event.cwd,
      transcript_path: file,
      ...event.payload,
    }
    stripLargeImageData(payload, config.maxImageDataChars)
    const envelope = {
      agentClass: 'claude-code',
      sessionId,
      agentId: event.agentId,
      hookName: event.hookName,
      cwd: event.cwd ?? null,
      timestamp: event.ts,
      payload,
      _meta: event.agentMeta ? { session, agent: event.agentMeta } : { session },
    }
    if (event.flags) envelope.flags = event.flags
    const result = await postJson(`${config.apiBaseUrl}/events`, envelope, { log })
    if (result.status !== 201) {
      throw new Error(`POST /events returned ${result.status}: ${result.error ?? ''}`)
    }
  }
  return events.length
}

function readState(stateFile) {
  if (!existsSync(stateFile)) return { imported: [], pending: [] }
  return JSON.parse(readFileSync(stateFile, 'utf8'))
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function listTranscripts(projectsDir) {
  return readdirSync(projectsDir, { withFileTypes: true })
    .filter((dirent) => dirent.isDirectory())
    .flatMap((dirent) => {
      const dir = join(projectsDir, dirent.name)
      return readdirSync(dir)
        .filter((name) => name.endsWith('.jsonl'))
        .map((name) => join(dir, name))
    })
}

/**
 * Import every Claude Code transcript the server has not seen yet.
 * A session already known to the server was captured live and is left
 * untouched. The state file lets later runs skip finished sessions without
 * asking the server; `pending` holds sessions whose import started but did
 * not finish, so they are retried instead of being mistaken for live ones.
 */
export async function importTranscripts(config, log) {
  const projectsDir = config.transcriptClaudeHost
  if (!projectsDir || !existsSync(projectsDir)) {
    log.info(`Transcript import skipped: ${projectsDir || 'projects dir'} not found`)
    return
  }

  const lockFile = join(config.localDataRootDir, 'transcript-import.lock')
  if (existsSync(lockFile) && isProcessAlive(Number(readFileSync(lockFile, 'utf8')))) {
    log.info('Transcript import already running')
    return
  }
  writeFileSync(lockFile, String(process.pid))

  const stateFile = join(config.localDataRootDir, 'transcript-import.json')
  try {
    const state = readState(stateFile)
    const imported = new Set(state.imported)
    const pending = new Set(state.pending)
    const saveState = () =>
      writeFileSync(stateFile, JSON.stringify({ imported: [...imported], pending: [...pending] }))

    for (const file of listTranscripts(projectsDir)) {
      const sessionId = basename(file, '.jsonl')
      if (imported.has(sessionId)) continue

      if (!pending.has(sessionId)) {
        const known = await getJson(
          `${config.apiBaseUrl}/sessions/${encodeURIComponent(sessionId)}`,
          { log },
        )
        if (known.status === 0) {
          log.error(`Transcript import stopped: server unreachable (${known.error})`)
          return
        }
        if (known.status === 200) {
          imported.add(sessionId)
          saveState()
          continue
        }
      }

      pending.add(sessionId)
      saveState()
      try {
        const count = await importSession(config, log, file, sessionId)
        pending.delete(sessionId)
        imported.add(sessionId)
        saveState()
        log.info(`Imported ${count} events from ${file}`)
      } catch (err) {
        log.error(`Transcript import failed for ${file}: ${err.message}`)
      }
    }
  } finally {
    unlinkSync(lockFile)
  }
}
