import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Save, Trash2 } from 'lucide-react'
import { api, ApiError } from '@/lib/api-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Session } from '@/types'

const INDEX_FILE = 'MEMORY.md'

function memoryDirOf(transcriptPath: string): string {
  return `${transcriptPath.slice(0, transcriptPath.lastIndexOf('/'))}/memory`
}

/**
 * Viewer and editor for the agent memory of a project. Claude Code keeps one
 * memory folder per working directory, so a project whose sessions ran in
 * several directories has several; each is reached through one of its sessions.
 */
export function ProjectMemoryTab({ sessions }: { sessions: Session[] }) {
  const folders = useMemo(() => {
    const byDir = new Map<string, string>()
    for (const session of sessions) {
      if (!session.transcriptPath) continue
      const dir = memoryDirOf(session.transcriptPath)
      if (!byDir.has(dir)) byDir.set(dir, session.id)
    }
    return [...byDir].map(([dir, sessionId]) => ({ dir, sessionId }))
  }, [sessions])
  const [selectedDir, setSelectedDir] = useState<string | null>(null)
  const folder = folders.find((f) => f.dir === selectedDir) ?? folders[0]

  if (!folder) {
    return (
      <p className="px-5 py-4 text-xs text-muted-foreground">
        No session of this project has a transcript, so its memory folder is unknown.
      </p>
    )
  }

  return (
    <div className="px-5 py-4 text-xs flex flex-col gap-3 overflow-y-auto">
      <p className="text-muted-foreground">
        Memory belongs to the project folder: every session started in the same folder shares it.{' '}
        {INDEX_FILE} is the index loaded into each session; the other files are read only when the
        index points to them, so add a line there for each new file.
      </p>
      {folders.length > 1 ? (
        <select
          className="h-7 rounded-md border border-input bg-transparent px-2 font-mono outline-none"
          value={folder.dir}
          onChange={(e) => setSelectedDir(e.target.value)}
        >
          {folders.map((f) => (
            <option key={f.dir} value={f.dir}>
              {f.dir}
            </option>
          ))}
        </select>
      ) : (
        <p className="font-mono text-muted-foreground break-all">{folder.dir}</p>
      )}
      <MemoryEditor key={folder.dir} sessionId={folder.sessionId} />
    </div>
  )
}

function MemoryEditor({ sessionId }: { sessionId: string }) {
  const queryClient = useQueryClient()
  const queryKey = ['session-memory', sessionId]
  const { data, isLoading, error } = useQuery({
    queryKey,
    queryFn: () => api.getSessionMemory(sessionId),
  })
  const files = data?.files ?? []

  const [selected, setSelected] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [newName, setNewName] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const current = files.find((f) => f.name === selected) ?? null
  const isNewFile = selected !== null && current === null
  const dirty = selected !== null && draft !== (current?.content ?? '')

  useEffect(() => {
    if (selected === null && files.length > 0) {
      setSelected(files[0].name)
      setDraft(files[0].content)
    }
  }, [files, selected])

  function open(name: string, content: string) {
    setSelected(name)
    setDraft(content)
    setConfirmDelete(false)
    setActionError(null)
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setActionError(null)
    try {
      await action()
      await queryClient.invalidateQueries({ queryKey })
    } catch (err) {
      setActionError(err instanceof ApiError ? (err.serverMessage ?? err.message) : String(err))
    } finally {
      setBusy(false)
    }
  }

  function startNewFile() {
    const trimmed = newName.trim()
    if (!trimmed) return
    const name = trimmed.endsWith('.md') ? trimmed : `${trimmed}.md`
    const existing = files.find((f) => f.name === name)
    open(name, existing?.content ?? '')
    setNewName('')
  }

  if (isLoading) return <p className="text-muted-foreground">Loading memory…</p>
  if (error) {
    return (
      <p className="text-destructive">
        {error instanceof ApiError ? (error.serverMessage ?? error.message) : String(error)}
      </p>
    )
  }

  return (
    <div className="flex gap-3 min-h-0">
      <div className="w-44 shrink-0 flex flex-col gap-1">
        {files.length === 0 && !isNewFile && (
          <p className="text-muted-foreground">No memory saved for this project yet.</p>
        )}
        {files.map((file) => (
          <button
            key={file.name}
            className={`text-left truncate rounded px-2 py-1 cursor-pointer ${
              selected === file.name ? 'bg-muted text-foreground' : 'hover:bg-muted/50'
            }`}
            title={`Updated ${new Date(file.updatedAt).toLocaleString()}`}
            onClick={() => open(file.name, file.content)}
          >
            {file.name}
          </button>
        ))}
        {isNewFile && <span className="rounded px-2 py-1 bg-muted truncate">{selected} (new)</span>}
        <div className="flex gap-1 mt-2">
          <Input
            className="h-7 text-xs md:text-xs px-2"
            placeholder="new-file.md"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && startNewFile()}
          />
          <Button size="xs" variant="outline" title="New memory file" onClick={startNewFile}>
            <Plus />
          </Button>
        </div>
      </div>

      {selected !== null && (
        <div className="flex-1 min-w-0 flex flex-col gap-2">
          <textarea
            className="w-full h-72 rounded-md border border-input bg-transparent p-2 font-mono text-xs outline-none focus-visible:border-ring"
            value={draft}
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              disabled={busy || !dirty}
              onClick={() => run(() => api.saveSessionMemoryFile(sessionId, selected, draft))}
            >
              <Save /> Save
            </Button>
            {current && (
              <Button
                size="xs"
                variant={confirmDelete ? 'destructive' : 'outline'}
                disabled={busy}
                onClick={() => {
                  if (!confirmDelete) return setConfirmDelete(true)
                  run(async () => {
                    await api.deleteSessionMemoryFile(sessionId, selected)
                    setSelected(null)
                    setConfirmDelete(false)
                  })
                }}
              >
                <Trash2 /> {confirmDelete ? 'Confirm delete' : 'Delete'}
              </Button>
            )}
            {dirty && <span className="text-muted-foreground">Unsaved changes</span>}
            {actionError && <span className="text-destructive">{actionError}</span>}
          </div>
        </div>
      )}
    </div>
  )
}
