import { createEngine, type Db, type Host, httpOver, UserError, type Value } from '@flugpost/core'
import { answerFor, type Question, type Reply } from '@flugpost/core/apart'
import { invoke } from '@tauri-apps/api/core'
import type { Place } from './engine.ts'
import { mailOver } from './mail.ts'
import { fetchOver, loadPage } from './page.ts'
import { deviceAi, files, isAndroid, push } from './phone-native.ts'
import { fetchOut } from './proxy.ts'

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

/** Tauri never answers when a text ends in half an emoji, and everything else would wait for ever. */
const whole = (params: Value[] = []) =>
  params.map((value) => (typeof value === 'string' ? value.toWellFormed() : value))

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
  all: (sql, params) => read(sql, whole(params)),
  run: (sql, params) => invoke('db_batch', { statements: [{ sql, params: whole(params) }] }),
  batch: (statements) =>
    invoke('db_batch', {
      statements: statements.map(({ sql, params }) => ({ sql, params: whole(params) })),
    }),
}

const computer: Pick<Host, 'kind' | 'files' | 'runProgram' | 'hasShortArguments'> = {
  kind: 'desktop',
  files: {
    read: async (folder, path) =>
      (await invoke<string | null>('file_read', { folder, path })) ?? undefined,
    write: (folder, path, content) => invoke('file_write', { folder, path, content }),
    remove: (folder, path) => invoke('file_remove', { folder, path }),
    list: (folder) => invoke('file_list', { folder }),
  },
  runProgram: (program, args, input) =>
    invoke<string>('run_program', { program, args, input }).catch((problem) => {
      // Tauri hands over the text alone, and only a UserError is shown to people.
      throw new UserError(String(problem))
    }),
  hasShortArguments: navigator.userAgent.includes('Windows'),
}

/** The window of an iPhone also works while nobody sees it, see Refresh.swift. */
const isIphone = place === 'phone' && !isAndroid

/** iOS can stop the hidden app at any moment and let it go on hours later. */
let beat = Date.now()
let stoodStillAt = 0
function feel(): void {
  const now = Date.now()
  if (now - beat > 5000) stoodStillAt = now
  beat = now
}
if (isIphone) setInterval(feel, 1000)
async function wasAway(since: number): Promise<boolean> {
  if (!isIphone) return invoke('was_away', { since })
  feel()
  return stoodStillAt >= since
}

const host: Host = {
  ...(place === 'desktop'
    ? computer
    : { kind: 'phone', files, push: isAndroid ? push : undefined }),
  // It answers only while the app is on the screen.
  deviceAi: place === 'phone' ? deviceAi : undefined,
  fetch: place === 'background' ? fetchOver(invoke) : fetchOut,
  openMail: mailOver(invoke),
  clouds: __CLOUDS__,
  wakesRarely: place === 'background' || isIphone,
  wasAway: place === 'phone' ? wasAway : undefined,
  // The page answers this one, see engine.ts.
  isOnWifi: place === 'desktop' ? undefined : () => invoke('is_free'),
}

// A page that was loaded anew waits for nothing yet, but the app may still think so.
if (place === 'phone') void deviceAi.stayAwake(false)

const http = httpOver(async (url, init) => {
  const { signal } = init
  const hasEnded = new Promise<never>((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  try {
    return await Promise.race([loadPage(invoke, url, init), hasEnded])
  } catch (problem) {
    const host = new URL(url).hostname
    if (signal?.aborted) throw problem
    // In a bad network, the question for the address of a website can hang as long as the page itself.
    const isKnown = invoke<boolean>('has_address', { host })
    if (await Promise.race([isKnown, hasEnded])) throw problem
    throw new Error(`ENOTFOUND ${host}`)
  }
})

/** Nothing else may touch a database that is being rescued. */
async function mend({ id, name, input }: Question): Promise<void> {
  if (name === 'ready') return postMessage({ id } satisfies Reply)
  try {
    const { rescue } = await import('@flugpost/core/rescue')
    postMessage({ id, result: await rescue(db, String(input)) } satisfies Reply)
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error)
    postMessage({ id, problem } satisfies Reply)
  }
}

const answer =
  place === 'rescue'
    ? mend
    : answerFor(createEngine({ db, host, http }), (reply) => postMessage(reply))

addEventListener('message', ({ data }: MessageEvent<ToWorker>) => {
  if (!('answer' in data)) return void answer(data)
  const errand = errands.get(data.answer)
  errands.delete(data.answer)
  if ('problem' in data) errand?.reject(data.problem)
  else errand?.resolve(data.result)
})
