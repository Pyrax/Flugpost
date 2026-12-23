import { Encoder } from './text.ts'

/** Headers, Response and AbortController, as far as the engine and the AI libraries use them. */
export class HeaderList {
  private map = new Map<string, string>()
  constructor(init?: HeaderList | Record<string, string> | Iterable<[string, string]> | null) {
    if (!init) return
    const entries =
      Symbol.iterator in init ? (init as Iterable<[string, string]>) : Object.entries(init)
    for (const [name, value] of entries) if (value !== undefined) this.append(name, value)
  }
  get(name: string): string | null {
    return this.map.get(name.toLowerCase()) ?? null
  }
  has(name: string): boolean {
    return this.map.has(name.toLowerCase())
  }
  set(name: string, value: string): void {
    this.map.set(name.toLowerCase(), String(value).trim())
  }
  append(name: string, value: string): void {
    const before = this.get(name)
    this.set(name, before === null ? value : `${before}, ${value}`)
  }
  delete(name: string): void {
    this.map.delete(name.toLowerCase())
  }
  forEach(run: (value: string, name: string) => void): void {
    this.map.forEach(run)
  }
  entries() {
    return this.map.entries()
  }
  keys() {
    return this.map.keys()
  }
  values() {
    return this.map.values()
  }
  [Symbol.iterator]() {
    return this.map.entries()
  }
}

type Listener = (event: { type: 'abort' }) => void

export class Signal {
  aborted = false
  reason: unknown
  onabort: Listener | null = null
  private listeners = new Set<Listener>()
  addEventListener(_: string, listener: Listener): void {
    this.listeners.add(listener)
  }
  removeEventListener(_: string, listener: Listener): void {
    this.listeners.delete(listener)
  }
  throwIfAborted(): void {
    if (this.aborted) throw this.reason
  }
  /** Only the controller calls this. */
  stop(reason: unknown): void {
    if (this.aborted) return
    this.aborted = true
    this.reason = reason
    const event = { type: 'abort' } as const
    this.onabort?.(event)
    for (const listener of [...this.listeners]) listener(event)
    this.listeners.clear()
  }
  static timeout(ms: number): Signal {
    const signal = new Signal()
    setTimeout(() => signal.stop(named('TimeoutError', 'This took too long.')), ms)
    return signal
  }
  static any(signals: Signal[]): Signal {
    const signal = new Signal()
    for (const one of signals) {
      if (one.aborted) signal.stop(one.reason)
      else one.addEventListener('abort', () => signal.stop(one.reason))
    }
    return signal
  }
}

const named = (name: string, message: string) => Object.assign(new Error(message), { name })

export class Controller {
  readonly signal = new Signal()
  abort(reason: unknown = named('AbortError', 'Stopped')): void {
    this.signal.stop(reason)
  }
}

/** The body of an answer that arrives in parts. */
export class Parts implements AsyncIterable<Uint8Array> {
  private waiting: Uint8Array[] = []
  private wake?: () => void
  private isDone = false
  private error?: Error
  private readonly onCancel: () => void
  constructor(onCancel: () => void) {
    this.onCancel = onCancel
  }
  push(text: string): void {
    this.waiting.push(new Encoder().encode(text))
    this.wake?.()
  }
  end(error?: Error): void {
    this.isDone = true
    this.error = error
    this.wake?.()
  }
  async read(): Promise<{ done: boolean; value?: Uint8Array }> {
    while (this.waiting.length === 0 && !this.isDone)
      await new Promise<void>((resolve) => {
        this.wake = resolve
      })
    const value = this.waiting.shift()
    if (value) return { done: false, value }
    if (this.error) throw this.error
    return { done: true }
  }
  async cancel(): Promise<void> {
    if (!this.isDone) this.onCancel()
    this.isDone = true
    this.waiting = []
  }
  getReader() {
    return { read: () => this.read(), cancel: () => this.cancel(), releaseLock: () => {} }
  }
  async *[Symbol.asyncIterator](): AsyncGenerator<Uint8Array> {
    try {
      while (true) {
        const { done, value } = await this.read()
        if (done || !value) return
        yield value
      }
    } finally {
      await this.cancel()
    }
  }
}

export class Answer {
  readonly status: number
  readonly statusText = ''
  readonly headers: HeaderList
  readonly url: string
  readonly body: Parts | null
  readonly redirected = false
  readonly type = 'basic'
  bodyUsed = false
  constructor(
    body?: string | Parts | null,
    init: { status?: number; headers?: Record<string, string>; url?: string } = {},
  ) {
    this.status = init.status ?? 200
    this.headers = new HeaderList(init.headers)
    this.url = init.url ?? ''
    if (typeof body === 'string') {
      this.body = new Parts(() => {})
      this.body.push(body)
      this.body.end()
    } else this.body = body ?? null
  }
  get ok(): boolean {
    return this.status >= 200 && this.status < 300
  }
  async text(): Promise<string> {
    this.bodyUsed = true
    const decoder = new TextDecoder()
    let text = ''
    for await (const part of this.body ?? []) text += decoder.decode(part, { stream: true })
    return text + decoder.decode()
  }
  async json(): Promise<unknown> {
    return JSON.parse(await this.text())
  }
}
