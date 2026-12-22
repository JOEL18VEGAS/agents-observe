// app/server/src/services/session-memory.ts
// Claude Code keeps its auto-memory per project in `<project dir>/memory`,
// next to that project's session transcripts: a MEMORY.md index loaded
// into every session plus one markdown file per remembered fact.
import { promises as fs } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { resolveTranscriptPath, type BindMountBase } from './transcript-path'

export class SessionMemoryError extends Error {}

export interface MemoryFile {
  name: string
  content: string
  updatedAt: number
}

const MEMORY_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/

/**
 * Resolve the memory directory for a session. `transcript_path` arrives
 * over the unauthenticated events API, so the project dir must really sit
 * inside `rootDir` before anything is read or written under it.
 */
async function resolveMemoryDir(
  transcriptHostPath: string,
  bases: BindMountBase[],
  rootDir: string,
): Promise<string> {
  if (!rootDir) throw new SessionMemoryError('Memory access is not configured on this server.')
  const projectDir = dirname(resolveTranscriptPath(transcriptHostPath, bases))
  let realProjectDir: string
  let realRoot: string
  try {
    realProjectDir = await fs.realpath(projectDir)
    realRoot = await fs.realpath(rootDir)
  } catch (err: any) {
    if (err?.code === 'ENOENT') throw new SessionMemoryError('Project directory not found.')
    throw err
  }
  if (!realProjectDir.startsWith(realRoot + sep)) {
    throw new SessionMemoryError(`Project directory is outside ${rootDir}.`)
  }
  return join(realProjectDir, 'memory')
}

export async function listMemoryFiles(
  transcriptHostPath: string,
  bases: BindMountBase[],
  rootDir: string,
): Promise<MemoryFile[]> {
  const memoryDir = await resolveMemoryDir(transcriptHostPath, bases, rootDir)
  let names: string[]
  try {
    names = await fs.readdir(memoryDir)
  } catch (err: any) {
    if (err?.code === 'ENOENT') return []
    throw err
  }
  const files = await Promise.all(
    names
      .filter((name) => MEMORY_FILE_NAME.test(name))
      .map(async (name) => {
        const path = join(memoryDir, name)
        const [content, stat] = await Promise.all([fs.readFile(path, 'utf8'), fs.stat(path)])
        return { name, content, updatedAt: stat.mtimeMs }
      }),
  )
  // The index first: it is what every session actually loads.
  return files.sort(
    (a, b) =>
      Number(b.name === 'MEMORY.md') - Number(a.name === 'MEMORY.md') ||
      a.name.localeCompare(b.name),
  )
}

export async function writeMemoryFile(
  transcriptHostPath: string,
  bases: BindMountBase[],
  rootDir: string,
  name: string,
  content: string,
): Promise<void> {
  if (!MEMORY_FILE_NAME.test(name)) {
    throw new SessionMemoryError(
      'Memory file names use letters, digits, dot, dash or underscore and end in .md.',
    )
  }
  const memoryDir = await resolveMemoryDir(transcriptHostPath, bases, rootDir)
  await fs.mkdir(memoryDir, { recursive: true })
  await fs.writeFile(join(memoryDir, name), content, 'utf8')
}

export async function deleteMemoryFile(
  transcriptHostPath: string,
  bases: BindMountBase[],
  rootDir: string,
  name: string,
): Promise<void> {
  if (!MEMORY_FILE_NAME.test(name)) throw new SessionMemoryError('Invalid memory file name.')
  const memoryDir = await resolveMemoryDir(transcriptHostPath, bases, rootDir)
  await fs.rm(join(memoryDir, name), { force: true })
}
