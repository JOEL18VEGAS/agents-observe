// app/server/src/services/transcript-delete.ts
import { promises as fs } from 'node:fs'
import { sep } from 'node:path'
import { resolveTranscriptPath, type BindMountBase } from './transcript-path'

export class TranscriptDeleteError extends Error {}

/**
 * Remove a session's transcript file and its sibling directory (subagent
 * transcripts and stored tool results) so the session also disappears from
 * the agent's own history.
 *
 * `transcript_path` arrives over the unauthenticated events API, so the
 * path is only deleted when its real location is a `.jsonl` file inside
 * `deleteDir`. Returns false when there is nothing to delete.
 */
export async function deleteSessionTranscript(
  hostPath: string | null,
  bases: BindMountBase[],
  deleteDir: string,
): Promise<boolean> {
  if (!hostPath || !deleteDir) return false

  let transcript: string
  let allowedRoot: string
  try {
    transcript = await fs.realpath(resolveTranscriptPath(hostPath, bases))
    allowedRoot = await fs.realpath(deleteDir)
  } catch (err: any) {
    if (err?.code === 'ENOENT') return false
    throw err
  }

  if (!transcript.endsWith('.jsonl') || !transcript.startsWith(allowedRoot + sep)) {
    throw new TranscriptDeleteError(`Refusing to delete a path outside ${deleteDir}: ${hostPath}`)
  }

  await fs.rm(transcript)
  await fs.rm(transcript.slice(0, -'.jsonl'.length), { recursive: true, force: true })
  return true
}
