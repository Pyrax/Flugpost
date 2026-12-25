import type { FileLog } from '../src/careful.ts'
import { connectors } from '../src/connectors/index.ts'
import type { OutgoingItem, Values } from '../src/connectors/types.ts'
import type { Context } from '../src/context.ts'
import type { HttpOptions, HttpResponse } from '../src/http.ts'

/** What a service answers: a body, or a number and a body. The first part of an address that fits wins. */
type Answers = Record<string, unknown | [number, unknown]>

interface Sent {
  url: string
  method: string
  headers: Record<string, string>
  json: ReturnType<typeof JSON.parse>
  body: string
}

/** Connects one service as a person would and lets it send. Nothing leaves this computer. */
export function connect(id: string, answers: Answers = {}, given: Record<string, string> = {}) {
  const connector = connectors.find((entry) => entry.id === id)
  if (!connector) throw new Error(`There is no connector ${id}.`)
  const sent: Sent[] = []
  const http = async (url: string, options: HttpOptions = {}): Promise<HttpResponse> => {
    const { method = 'GET', headers = {}, body = '' } = options
    const json = /^application\/json/.test(headers['Content-Type'] ?? '') ? JSON.parse(body) : {}
    sent.push({ url, method, headers, json, body })
    const found = Object.entries(answers).find(([part]) => `${method} ${url}`.includes(part))?.[1]
    const [status, answer] =
      Array.isArray(found) && typeof found[0] === 'number' ? found : [200, found ?? {}]
    const text = typeof answer === 'string' ? answer : JSON.stringify(answer)
    return { ok: status < 300, status, url, text, headers: new Headers(given) }
  }
  const names = new Map<string, { path: string; hash: string }>()
  const log: FileLog = {
    find: async (item) => names.get(item),
    keep: async (item, path, hash) => void names.set(item, { path, hash }),
  }
  const context = {
    http,
    now: () => 1_790_000_000_000,
    host: { url: 'https://flug.example' },
    db: { all: async () => [] },
  }
  let ready: Values = {}
  const itemOf = (item: Partial<OutgoingItem>): OutgoingItem => ({
    id: 'a1',
    delivery: '0123456789abcdef0123456789abcdef',
    kind: 'article',
    title: 'One',
    url: 'https://site.example/a',
    text: 'A text.',
    markdown: 'A text.',
    tags: [],
    outlet: 'Alpha',
    publishedAt: 0,
    ...item,
  })
  return {
    sent,
    names,
    async prepare(values: Values) {
      ready = (await connector.prepare?.(context as unknown as Context, values)) ?? values
      return ready
    },
    check: () => connector.check?.(context as unknown as Context, ready),
    async send(item: Partial<OutgoingItem> = {}) {
      await connector.send(context as unknown as Context, ready, itemOf(item), log)
      return sent.at(-1) as Sent
    },
    find: (item: Partial<OutgoingItem> = {}, values = ready) =>
      connector.find?.(context as unknown as Context, values, itemOf(item)),
  }
}

export const summary = { kind: 'summary', url: null, text: '', outlet: undefined } as const
