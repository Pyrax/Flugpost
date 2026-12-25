import { isFree } from '@flugpost/app/pictures'
import type { Notice } from '@flugpost/core'
import { followTimeZone } from '../app/zone.ts'
import { startWorker } from './engine.ts'
import { keepFront } from './front.ts'
import { fetchOver } from './page.ts'
import { inTurn, keepChanges, workAndTell } from './tell.ts'

/**
 * One round of work while nobody sees the app on Android: looks for news and tells about them. If Android still keeps
 * the window, its page sleeps. Nobody sees this page either, and Tauri is not there, so Kotlin answers it, see
 * BackgroundPage.kt in apps/desktop.
 */
interface Native {
  /** Calls `answer` with the same number when it is done. */
  run(id: number, command: string, args: string): void
  end(): void
}
const page = window as unknown as {
  FlugpostWork: Native
  answer(id: number, isDone: boolean, result: unknown): void
}

/** Kotlin can only answer with text, also where Rust answers with bytes. */
const inBytes = new Set(['load_page', 'mail'])
const bytesOf = (text: unknown) =>
  Uint8Array.from(atob(String(text)), (letter) => letter.charCodeAt(0)).buffer

const waiting = new Map<number, PromiseWithResolvers<unknown>>()
let last = 0
page.answer = (id, isDone, result) => {
  const answer = waiting.get(id)
  waiting.delete(id)
  if (isDone) answer?.resolve(result)
  else answer?.reject(result)
}
const invoke = (command: string, args: unknown): Promise<unknown> => {
  const id = ++last
  const answer = Promise.withResolvers<unknown>()
  waiting.set(id, answer)
  page.FlugpostWork.run(id, command, JSON.stringify(args ?? {}))
  return inBytes.has(command) ? answer.promise.then(bytesOf) : answer.promise
}

const note = ({ id, title, body, kind }: Notice, path: string) =>
  invoke('plugin:phone|note', { id, title, body, path, alert: kind === 'alert' })

const send = fetchOver(invoke)
/** Many photos lie behind a redirect, and here nobody else follows it. */
async function load(address: string, hops = 5): Promise<Response> {
  const response = await send(address, { headers: { 'User-Agent': navigator.userAgent } })
  const next = response.status < 400 && response.headers.get('location')
  return next && hops > 0 ? load(new URL(next, address).href, hops - 1) : response
}

startWorker('background', invoke)
  .then(async ({ tick, client }) => {
    client.subscribe((event) => {
      if (event.type === 'changed') keepChanges(event.topics)
    })
    await followTimeZone(client).catch(() => {})
    await workAndTell(() => inTurn(30_000, tick), client, note)
    // So the next start of the app begins with what is new now.
    await keepFront(client, load, isFree())
  })
  .catch((error) => console.error('Flugpost:', error))
  .finally(() => page.FlugpostWork.end())
