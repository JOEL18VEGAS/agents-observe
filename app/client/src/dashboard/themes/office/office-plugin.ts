import * as React from 'react'
import type { ComponentType } from 'react'

/**
 * Loader for the pixel office bundle (app/office, served from /office/client.js).
 * The bundle is written against a plugin host: it registers itself through
 * `window.__ModuleLoader__` and reads its data from two subscribable lists. This
 * module is that host, reduced to what the office page actually uses.
 */

interface OfficeModule {
  factory: (require: (name: string) => unknown) => { apply: (ctx: OfficeContext) => void }
}

declare global {
  interface Window {
    __ModuleLoader__?: { load: (module: OfficeModule) => void }
  }
}

export interface OfficeStore<T> {
  getSnapshot: () => T
  subscribe: (listener: () => void) => () => void
  set: (next: T) => void
}

export interface OfficeContext {
  effect: (run: () => void | (() => void)) => void
  locale: {
    register: (namespace: string, strings: OfficeDictionaries) => void
    bind: (namespace: string) => (key: string) => string
    subscribe: () => () => void
  }
  slots: {
    inject: (name: string, run: () => void) => void
    register: (
      descriptor: { name: string },
      component: ComponentType<{ ctx: OfficeContext }>,
    ) => void
  }
  sessions: { list: OfficeStore<unknown> }
  workspaces: { list: OfficeStore<unknown> }
  uiWorkspace: { openSession: (id: string) => void }
}

type OfficeDictionaries = Record<string, Record<string, string>>

const MAIN_SLOT = 'main'
const LANGUAGE = 'en'

export function createOfficeStore<T>(initial: T): OfficeStore<T> {
  let snapshot = initial
  let serialized = ''
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    // The page repaints on every new snapshot object, so an unchanged poll
    // result must keep the previous identity.
    set(next) {
      const text = JSON.stringify(next)
      if (text === serialized) return
      serialized = text
      snapshot = next
      for (const listener of listeners) listener()
    },
  }
}

let modulePromise: Promise<OfficeModule> | null = null

function loadOfficeModule(): Promise<OfficeModule> {
  modulePromise ??= new Promise<OfficeModule>((resolve, reject) => {
    window.__ModuleLoader__ = { load: resolve }
    const script = document.createElement('script')
    script.src = `${import.meta.env.BASE_URL}office/client.js`
    script.onerror = () => {
      modulePromise = null
      reject(new Error('Could not load the office bundle'))
    }
    document.head.appendChild(script)
  })
  return modulePromise
}

export interface MountedOffice {
  Page: ComponentType<{ ctx: OfficeContext }>
  ctx: OfficeContext
  dispose: () => void
}

/** Run the office plugin against a host context and return its main page. */
export async function mountOffice(
  host: Pick<OfficeContext, 'sessions' | 'workspaces' | 'uiWorkspace'>,
): Promise<MountedOffice> {
  const module = await loadOfficeModule()
  const plugin = module.factory((name) => {
    if (name === 'react') return React
    throw new Error(`module not provided by this host: ${name}`)
  })

  const cleanups: Array<() => void> = []
  const dictionaries: Record<string, OfficeDictionaries> = {}
  let Page: MountedOffice['Page'] | null = null

  const ctx: OfficeContext = {
    ...host,
    effect(run) {
      const cleanup = run()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
    locale: {
      register(namespace, strings) {
        dictionaries[namespace] = strings
      },
      bind: (namespace) => (key) => dictionaries[namespace]?.[LANGUAGE]?.[key] ?? key,
      subscribe: () => () => {},
    },
    slots: {
      inject(_name, run) {
        run()
      },
      register(descriptor, component) {
        if (descriptor.name === MAIN_SLOT) Page = component
      },
    },
  }

  plugin.apply(ctx)
  if (!Page) throw new Error('The office bundle registered no main page')
  return { Page, ctx, dispose: () => cleanups.forEach((cleanup) => cleanup()) }
}
