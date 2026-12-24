import type { Client } from '@flugpost/core'
import { keepTold, placeOf, sortNotices, toldBefore } from '../app/notices.ts'
import { startWorker } from './engine.ts'
import { keepFront } from './front.ts'
import { fetchOver } from './page.ts'

/**
 * One round of work while the app on Android is closed: looks for news and tells about them. Nobody sees this page, and
 * Tauri is not there, so Kotlin answers it, see BackgroundPage.kt in apps/desktop.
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
  // Kotlin can only answer with text.
  return command === 'load_page' ? answer.promise.then(bytesOf) : answer.promise
}

async function tell(client: Client): Promise<void> {
  const [settings, notices] = await Promise.all([
    client.call('settings.get', {}),
    client.call('notices.list', { status: 'new' }),
  ])
  const { fresh, told } = sortNotices(notices, settings, toldBefore())
  keepTold(told)
  if (!settings.notifications.channels.includes('app')) return
  for (const notice of fresh.slice(0, 8)) {
    const { id, title, body, kind } = notice
    const path = placeOf(notice)
    await invoke('plugin:phone|note', { id, title, body, path, alert: kind === 'alert' })
  }
}

const send = fetchOver(invoke)
/** Many photos lie behind a redirect, and here nobody else follows it. */
async function load(address: string, hops = 5): Promise<Response> {
  const response = await send(address, { headers: { 'User-Agent': navigator.userAgent } })
  const next = response.status < 400 && response.headers.get('location')
  return next && hops > 0 ? load(new URL(next, address).href, hops - 1) : response
}

startWorker('background', invoke)
  .then(async ({ tick, client }) => {
    await tick()
    await tell(client)
    // So the next start of the app begins with what is new now.
    await keepFront(client, load)
  })
  .catch((error) => console.error('Flugpost:', error))
  .finally(() => page.FlugpostWork.end())
