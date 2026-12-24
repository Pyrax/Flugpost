import { createEngine, type Db, type Host, httpOver, UserError, type Value } from '@flugpost/core'
import { answerFor, type Question } from '@flugpost/core/apart'
import { type InvokeArgs, invoke } from '@tauri-apps/api/core'
import { fetch as fetchOverTauri } from '@tauri-apps/plugin-http'
import type { Place } from './engine.ts'
import { fetchBehind } from './fetch-behind.ts'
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

/** The window names its worker after the place where it runs. */
const place = self.name as Place

const send: typeof fetchOverTauri =
  place === 'background'
    ? fetchBehind((command, args) => invoke(command, args as InvokeArgs))
    : fetchOverTauri

type Query = { sql: string; params: Value[] }
let asked: (Query & { answer: PromiseWithResolvers<unknown[]> })[] = []
const line = new MessageChannel()

/** What is asked at the same moment goes in one errand, because each of them takes a phone longer than its answer. */
function read<Row>(sql: string, params: Value[]): Promise<Row[]> {
  const answer = Promise.withResolvers<unknown[]>()
  if (asked.push({ sql, params, answer }) === 1) line.port2.postMessage(0)
  return answer.promise as Promise<Row[]>
}
line.port1.onmessage = async () => {
  const waiting = asked
  asked = []
  const queries = waiting.map(({ sql, params }): Query => ({ sql, params }))
  try {
    const answers = await invoke<({ Ok: unknown[] } | { Err: string })[]>('db_read', { queries })
    for (const [index, { answer }] of waiting.entries()) {
      const found = answers[index]
      if (found && 'Ok' in found) answer.resolve(found.Ok)
      else answer.reject(found?.Err)
    }
  } catch (problem) {
    for (const { answer } of waiting) answer.reject(problem)
  }
}

/** The database lives outside of the window, see apps/desktop/src-tauri/src/db.rs. */
const db: Db = {
  all: (sql, params = []) =>
    place === 'background' ? invoke('db_all', { sql, params }) : read(sql, params),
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
  ...(place === 'desktop' ? computer : { kind: 'phone', files }),
  fetch: (url, init) => send(url, init),
  clouds: __CLOUDS__,
}

/** A page with one errand, see apps/desktop/src-tauri/src/network.rs. */
async function load(request: { url: string } & RequestInit): Promise<Response> {
  if (place === 'background') return send(request.url, request)
  const page = new Uint8Array(await invoke<ArrayBuffer>('load_page', { request }))
  const size = new DataView(page.buffer).getUint32(0, true) + 4
  const head = JSON.parse(new TextDecoder().decode(page.subarray(4, size)))
  return new Response(size < page.length ? page.subarray(size) : null, head)
}

const http = httpOver(async (url, { signal, method, body, ...rest }) => {
  const headers = new Headers(rest.headers)
  if (body && !headers.has('Content-Type')) headers.set('Content-Type', 'text/plain;charset=UTF-8')
  const hasEnded = new Promise<never>((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  try {
    const request = { ...rest, url, method, body, headers: [...headers] as [string, string][] }
    return await Promise.race([load(request), hasEnded])
  } catch (problem) {
    const host = new URL(url).hostname
    if (signal?.aborted || (await invoke<boolean>('has_address', { host }))) throw problem
    throw new Error(`ENOTFOUND ${host}`)
  }
})

const answer = answerFor(createEngine({ db, host, http }), (reply) => postMessage(reply))

addEventListener('message', ({ data }: MessageEvent<ToWorker>) => {
  if (!('answer' in data)) return void answer(data)
  const errand = errands.get(data.answer)
  errands.delete(data.answer)
  if ('problem' in data) errand?.reject(data.problem)
  else errand?.resolve(data.result)
})
