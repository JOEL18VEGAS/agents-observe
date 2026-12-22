// app/server/src/routes/memory.ts
// Read and edit the agent memory of a session's project.
import { Hono } from 'hono'
import type { Context } from 'hono'
import type { EventStore } from '../storage/types'
import { config } from '../config'
import { apiError } from '../errors'
import {
  deleteMemoryFile,
  listMemoryFiles,
  SessionMemoryError,
  writeMemoryFile,
} from '../services/session-memory'

type Env = { Variables: { store: EventStore } }

const router = new Hono<Env>()

const MAX_MEMORY_FILE_CHARS = 200_000

async function transcriptPathOf(c: Context<Env>): Promise<string | null> {
  return c.get('store').getSessionTranscriptPath(c.req.param('sessionId'))
}

function memoryFailure(c: Context<Env>, err: unknown) {
  if (err instanceof SessionMemoryError) return apiError(c, 400, err.message)
  console.error('[memory] request failed:', err)
  return apiError(c, 500, err instanceof Error ? err.message : String(err))
}

router.get('/sessions/:sessionId/memory', async (c) => {
  const transcriptPath = await transcriptPathOf(c)
  if (!transcriptPath) return apiError(c, 404, 'No transcript path found for session.')
  try {
    const files = await listMemoryFiles(
      transcriptPath,
      config.transcriptStats.bases,
      config.claudeProjectsWritableDir,
    )
    return c.json({ files })
  } catch (err) {
    return memoryFailure(c, err)
  }
})

router.put('/sessions/:sessionId/memory/:name', async (c) => {
  const transcriptPath = await transcriptPathOf(c)
  if (!transcriptPath) return apiError(c, 404, 'No transcript path found for session.')
  const body = await c.req.json().catch(() => null)
  if (typeof body?.content !== 'string') return apiError(c, 400, 'content must be a string')
  if (body.content.length > MAX_MEMORY_FILE_CHARS) {
    return apiError(c, 413, `Memory files are limited to ${MAX_MEMORY_FILE_CHARS} characters.`)
  }
  try {
    await writeMemoryFile(
      transcriptPath,
      config.transcriptStats.bases,
      config.claudeProjectsWritableDir,
      c.req.param('name'),
      body.content,
    )
    return c.json({ ok: true })
  } catch (err) {
    return memoryFailure(c, err)
  }
})

router.delete('/sessions/:sessionId/memory/:name', async (c) => {
  const transcriptPath = await transcriptPathOf(c)
  if (!transcriptPath) return apiError(c, 404, 'No transcript path found for session.')
  try {
    await deleteMemoryFile(
      transcriptPath,
      config.transcriptStats.bases,
      config.claudeProjectsWritableDir,
      c.req.param('name'),
    )
    return c.json({ ok: true })
  } catch (err) {
    return memoryFailure(c, err)
  }
})

export default router
