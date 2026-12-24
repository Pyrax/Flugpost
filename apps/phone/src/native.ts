import type { Http, HttpResponse } from '@flugpost/core'
import { Answer, HeaderList, Parts, type Signal } from './web/fetch.ts'

/** The Kotlin side, see android/app/src/main/kotlin. Texts go in, and texts with JSON come back. */
interface Bridge {
  all(sql: string, params: string, done: Done): void
  batch(statements: string, done: Done): void
  fetch(options: string, done: Done): void
  stream(id: number, options: string, done: Done): void
  cancel(id: number): void
  readFile(folder: string, path: string, done: Done): void
  writeFile(folder: string, path: string, content: string, done: Done): void
  listFiles(folder: string, done: Done): void
  pickFolder(done: Done): void
  pickText(done: Done): void
  saveText(name: string, text: string): void
  allowNotes(done: Done): void
  notify(note: string): void
  openLink(address: string): void
  share(text: string): void
  copy(text: string): void
  play(sound: string): void
  /** Reads a text aloud. The answer is false when this language has no voice. */
  say(text: string, lang: string, rate: number, done: Done): void
  hush(): void
  leave(): void
  /** The first screen is there. */
  ready(): void
  /**
   * Whether the symbols of Android at the top and at the bottom should be dark, and the color behind the page,
   * which shows for a moment when the keyboard opens.
   */
  bars(isDarkAbove: boolean, isDarkBelow: boolean, ground: string): void
  remember(key: string, value: string): void
  /** What the next start shows first, or an empty text, and a list with the pictures it needs. */
  keepFront(front: string, photos: string): void
  finished(): void
}

type Done = (answer: string) => void

declare const NativeModules: { Flugpost: Bridge }

export const bridge = (): Bridge => NativeModules.Flugpost

/** Asks Android for something and waits for its answer. */
export const ask = <Result>(run: (bridge: Bridge, done: Done) => void): Promise<Result> =>
  new Promise((resolve, reject) => {
    run(bridge(), (answer) => {
      const { ok, error } = JSON.parse(answer) as { ok?: Result; error?: string }
      if (error === undefined) resolve(ok as Result)
      else reject(new Error(error))
    })
  })

type Emitter = {
  addListener(name: string, listener: (...values: never[]) => void): void
  removeListener(name: string, listener: (...values: never[]) => void): void
}

const emitter = () => lynx.getJSModule('GlobalEventEmitter') as unknown as Emitter

/** Hears what Android tells the page. Returns the way to stop. */
export function listen(name: string, listener: (...values: never[]) => void): () => void {
  emitter().addListener(name, listener)
  return () => emitter().removeListener(name, listener)
}

export const http: Http = async (url, options = {}) => {
  const { status, headers, ...rest } = await ask<
    Omit<HttpResponse, 'ok' | 'headers'> & { headers: Record<string, string> }
  >((native, done) => native.fetch(JSON.stringify({ url, ...options }), done))
  return { ...rest, status, ok: status >= 200 && status < 300, headers: new HeaderList(headers) }
}

const streams = new Map<number, Parts>()
let next = 1
let isListening = false

/** For AI services, whose answers arrive in parts. */
export async function stream(url: string, init: RequestInit = {}): Promise<Response> {
  if (!isListening) {
    isListening = true
    listen('stream', (id: number, text: string | null, error: string | null) => {
      const parts = streams.get(id)
      if (text !== null) return parts?.push(text)
      streams.delete(id)
      parts?.end(error ? new Error(error) : undefined)
    })
  }
  const id = next++
  const signal = init.signal as unknown as Signal | undefined
  signal?.throwIfAborted()
  const parts = new Parts(() => bridge().cancel(id))
  streams.set(id, parts)
  const stop = () => {
    bridge().cancel(id)
    parts.end(signal?.reason as Error)
  }
  signal?.addEventListener('abort', stop)
  const headers = Object.fromEntries(new HeaderList(init.headers as Record<string, string>))
  try {
    const start = await ask<{ status: number; headers: Record<string, string> }>((native, done) =>
      native.stream(
        id,
        JSON.stringify({
          url: String(url),
          method: init.method ?? 'GET',
          headers,
          body: init.body ?? undefined,
        }),
        done,
      ),
    )
    return new Answer(parts, { ...start, url: String(url) }) as unknown as Response
  } catch (error) {
    streams.delete(id)
    signal?.throwIfAborted()
    throw error
  }
}
