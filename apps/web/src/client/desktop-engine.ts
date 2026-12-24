import { createEngine, type Db, type Host, httpOver, UserError } from '@flugpost/core'
import { answerFor, type Question } from '@flugpost/core/apart'
import { invoke } from '@tauri-apps/api/core'
import { fetch as send } from '@tauri-apps/plugin-http'
import { files } from './phone-native.ts'

/**
 * The engine of the desktop app, in a worker, so that the window can answer while feeds are read. Only the window can
 * reach the native side, so what goes there takes a way through it.
 */
export type ToWorker = Question | { answer: number; result?: unknown; problem?: unknown }
export type Errand = { errand: number; command: string; args: unknown; options: unknown }

const errands = new Map<number, PromiseWithResolvers<unknown>>()
let last = 0

// The libraries of Tauri look here.
Object.assign(globalThis, {
  window: {
    __TAURI_INTERNALS__: {
      invoke(command: string, args: unknown, options: unknown) {
        const errand = ++last
        const answer = Promise.withResolvers<unknown>()
        errands.set(errand, answer)
        postMessage({ errand, command, args, options } satisfies Errand)
        return answer.promise
      },
    },
  },
})

/** The database lives outside of the window, see apps/desktop/src-tauri/src/db.rs. */
const db: Db = {
  all: (sql, params = []) => invoke('db_all', { sql, params }),
  run: (sql, params = []) => invoke('db_batch', { statements: [{ sql, params }] }),
  batch: (statements) => invoke('db_batch', { statements }),
}

const computer: Pick<Host, 'kind' | 'files' | 'runProgram'> = {
  kind: 'desktop',
  files: {
    read: async (folder, path) =>
      (await invoke<string | null>('file_read', { folder, path })) ?? undefined,
    write: (folder, path, content) => invoke('file_write', { folder, path, content }),
    list: (folder) => invoke('file_list', { folder }),
  },
  runProgram: (program, args, input) =>
    invoke<string>('run_program', { program, args, input }).catch((problem) => {
      // Tauri hands over the text alone, and only a UserError is shown to people.
      throw new UserError(String(problem))
    }),
}

const host: Host = {
  // The window names its worker after what it runs on.
  ...(self.name === 'phone' ? { kind: 'phone', files } : computer),
  fetch: (url, init) => send(url, init),
  clouds: __CLOUDS__,
}

const http = httpOver((url, init) => {
  const headers = new Headers(init.headers)
  // Without this, the plugin names the window as the origin, and Microsoft refuses to sign in a website this way.
  headers.set('Origin', '')
  return send(url, { ...init, headers, maxRedirections: 0 })
})

const answer = answerFor(createEngine({ db, host, http }), (reply) => postMessage(reply))

addEventListener('message', ({ data }: MessageEvent<ToWorker>) => {
  if (!('answer' in data)) return void answer(data)
  const errand = errands.get(data.answer)
  errands.delete(data.answer)
  if ('problem' in data) errand?.reject(data.problem)
  else errand?.resolve(data.result)
})
