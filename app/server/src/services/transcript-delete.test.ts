import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteSessionTranscript, TranscriptDeleteError } from './transcript-delete'

let root: string
let projects: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'transcript-delete-')))
  projects = join(root, 'projects')
  mkdirSync(join(projects, 'repo', 'abc', 'subagents'), { recursive: true })
  writeFileSync(join(projects, 'repo', 'abc.jsonl'), '{}')
  writeFileSync(join(projects, 'repo', 'abc', 'subagents', 'agent-1.jsonl'), '{}')
  writeFileSync(join(root, 'outside.jsonl'), '{}')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('deleteSessionTranscript', () => {
  test('removes the transcript and its sibling directory', async () => {
    const deleted = await deleteSessionTranscript(join(projects, 'repo', 'abc.jsonl'), [], projects)

    expect(deleted).toBe(true)
    expect(existsSync(join(projects, 'repo', 'abc.jsonl'))).toBe(false)
    expect(existsSync(join(projects, 'repo', 'abc'))).toBe(false)
  })

  test('translates the host path through the bind-mount bases', async () => {
    const bases = [{ host: '/Users/joe/.claude/projects', container: projects }]
    const deleted = await deleteSessionTranscript(
      '/Users/joe/.claude/projects/repo/abc.jsonl',
      bases,
      projects,
    )

    expect(deleted).toBe(true)
    expect(existsSync(join(projects, 'repo', 'abc.jsonl'))).toBe(false)
  })

  test('returns false when the transcript is already gone', async () => {
    expect(await deleteSessionTranscript(join(projects, 'repo', 'nope.jsonl'), [], projects)).toBe(
      false,
    )
  })

  test('returns false when deletion is not configured', async () => {
    expect(await deleteSessionTranscript(join(projects, 'repo', 'abc.jsonl'), [], '')).toBe(false)
    expect(existsSync(join(projects, 'repo', 'abc.jsonl'))).toBe(true)
  })

  test('refuses paths that escape the allowed directory', async () => {
    await expect(
      deleteSessionTranscript(join(projects, '..', 'outside.jsonl'), [], projects),
    ).rejects.toBeInstanceOf(TranscriptDeleteError)
    expect(existsSync(join(root, 'outside.jsonl'))).toBe(true)
  })

  test('refuses files that are not transcripts', async () => {
    writeFileSync(join(projects, 'repo', 'notes.txt'), 'keep')
    await expect(
      deleteSessionTranscript(join(projects, 'repo', 'notes.txt'), [], projects),
    ).rejects.toBeInstanceOf(TranscriptDeleteError)
  })
})
