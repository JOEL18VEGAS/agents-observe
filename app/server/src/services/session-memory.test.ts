import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  deleteMemoryFile,
  listMemoryFiles,
  SessionMemoryError,
  writeMemoryFile,
} from './session-memory'

let root: string
let projects: string
let transcript: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'session-memory-')))
  projects = join(root, 'projects')
  mkdirSync(join(projects, 'repo', 'memory'), { recursive: true })
  transcript = join(projects, 'repo', 'abc.jsonl')
  writeFileSync(join(projects, 'repo', 'memory', 'zeta.md'), 'zeta')
  writeFileSync(join(projects, 'repo', 'memory', 'MEMORY.md'), '- [Zeta](zeta.md)')
  writeFileSync(join(projects, 'repo', 'memory', 'notes.txt'), 'ignored')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('session memory', () => {
  test('lists markdown files with the index first', async () => {
    const files = await listMemoryFiles(transcript, [], projects)
    expect(files.map((f) => f.name)).toEqual(['MEMORY.md', 'zeta.md'])
    expect(files[1].content).toBe('zeta')
  })

  test('returns an empty list when the project has no memory yet', async () => {
    mkdirSync(join(projects, 'fresh'))
    expect(await listMemoryFiles(join(projects, 'fresh', 'x.jsonl'), [], projects)).toEqual([])
  })

  test('creates the memory dir and writes a file', async () => {
    mkdirSync(join(projects, 'fresh'))
    await writeMemoryFile(join(projects, 'fresh', 'x.jsonl'), [], projects, 'fact.md', 'hello')
    expect(readFileSync(join(projects, 'fresh', 'memory', 'fact.md'), 'utf8')).toBe('hello')
  })

  test('deletes a file', async () => {
    await deleteMemoryFile(transcript, [], projects, 'zeta.md')
    expect(existsSync(join(projects, 'repo', 'memory', 'zeta.md'))).toBe(false)
  })

  test('rejects names that could leave the memory dir', async () => {
    for (const name of ['../evil.md', 'a/b.md', '.hidden.md', 'notes.txt']) {
      await expect(writeMemoryFile(transcript, [], projects, name, 'x')).rejects.toBeInstanceOf(
        SessionMemoryError,
      )
    }
  })

  test('rejects a project dir outside the root', async () => {
    mkdirSync(join(root, 'elsewhere'))
    await expect(
      listMemoryFiles(join(root, 'elsewhere', 'x.jsonl'), [], projects),
    ).rejects.toBeInstanceOf(SessionMemoryError)
  })

  test('rejects when memory access is not configured', async () => {
    await expect(listMemoryFiles(transcript, [], '')).rejects.toBeInstanceOf(SessionMemoryError)
  })
})
