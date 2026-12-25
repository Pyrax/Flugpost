import { checkArrival } from './address.ts'
import { LimitError, SignedOutError } from './clouds/index.ts'
import { type Context, UserError } from './context.ts'
import type { HttpOptions, HttpResponse } from './http.ts'
import { isHeldUp, isWebPage, signInFirst } from './online.ts'
import type { Place } from './places.ts'
import { stopIn } from './stop.ts'

export type ServerPlace = Extract<Place, { kind: 'server' }>

/** Without `seen`, the answer to an exchange is everything of both. */
export async function askServer(
  { http, now }: Context,
  { url, token }: ServerPlace,
  what: 'sync.exchange' | 'sync.lock' | 'push.add' | 'push.remove',
  input: object,
  limits: Pick<HttpOptions, 'maxBytes' | 'timeout'> = {},
): Promise<string> {
  const response = await http(`${url.replace(/\/+$/, '')}/api/call/${what}`, {
    method: 'POST',
    own: true,
    ...limits,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  })
  checkArrival(url, response)
  if (response.status === 401)
    throw new SignedOutError('The server does not accept the key of this device.')
  if (!response.ok) throw refusal(response, now())
  if (isWebPage(response.text)) throw new UserError(noServer(url))
  return response.text
}

/** A server that can store nothing says why. */
function refusal({ status, text }: HttpResponse, now: number): UserError {
  const { kind, until = 0 } = stopIn(text, now) ?? {}
  if (kind === 'limit') {
    // Only an app on a device syncs with a server, so this is the clock of the person.
    const time = new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    return new LimitError(
      `The server has reached the limit that Cloudflare has for a day. Syncing goes on at ${time}, and everything else works.`,
      until,
    )
  }
  if (kind === 'full')
    return new UserError('The disk of the server is full. Its administrator has to make room.')
  const reason = status === 500 ? undefined : reasonIn(text)
  return new UserError(reason ?? `The server answered with error ${status}.`, status)
}

/** A server says itself what is wrong, unless it does not know it. Something in between may answer with a page. */
function reasonIn(text: string): string | undefined {
  try {
    const { error } = JSON.parse(text) as { error?: unknown }
    if (typeof error === 'string' && error) return error.slice(0, 300)
  } catch {}
  return undefined
}

/** The key in the answer of a server. In a hotel, a page of the network can come in its place. */
export async function keyIn(
  context: Context,
  url: string,
  response: HttpResponse,
): Promise<string> {
  const { ok, text } = response
  if (ok && isWebPage(text))
    throw new UserError((await isHeldUp(context, url)) ? signInFirst : noServer(url))
  const { key } = (ok ? JSON.parse(text) : {}) as { key?: string }
  if (!key) throw refusal(response, context.now())
  return key
}

const noServer = (url: string) => `There is no Flugpost server at ${new URL(url).host}.`
