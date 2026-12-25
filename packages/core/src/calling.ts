import { checkArrival } from './address.ts'
import { SignedOutError } from './clouds/index.ts'
import { wholeFile } from './clouds/types.ts'
import { type Context, UserError } from './context.ts'
import type { HttpResponse } from './http.ts'
import { isHeldUp, isWebPage, signInFirst } from './online.ts'
import type { Place } from './places.ts'

export type ServerPlace = Extract<Place, { kind: 'server' }>

/** Runs a command on a server. */
export async function askServer(
  { http }: Context,
  { url, token }: ServerPlace,
  name: string,
  input: unknown,
  timeout: number = wholeFile.timeout,
): Promise<string> {
  const response = await http(`${url.replace(/\/+$/, '')}/api/call/${name}`, {
    method: 'POST',
    own: true,
    ...wholeFile,
    timeout,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  })
  checkArrival(url, response)
  if (response.status === 401)
    throw new SignedOutError('The server does not accept the key of this device.')
  if (!response.ok) throw new UserError(reasonIn(response), response.status)
  if (isWebPage(response.text)) throw new UserError(noServer(url))
  return response.text
}

/** A server says itself what is wrong, but something in between may answer with a page. */
function reasonIn({ status, text }: HttpResponse): string {
  try {
    const { error } = JSON.parse(text) as { error?: unknown }
    if (typeof error === 'string' && error) return error.slice(0, 300)
  } catch {}
  return `The server answered with error ${status}.`
}

/** The key in the answer of a server. In a hotel, a page of the network can come in its place. */
export async function keyIn(
  context: Context,
  url: string,
  { ok, status, text }: HttpResponse,
): Promise<string> {
  if (ok && isWebPage(text))
    throw new UserError((await isHeldUp(context, url)) ? signInFirst : noServer(url))
  const { key } = (ok ? JSON.parse(text) : {}) as { key?: string }
  if (!key) throw new UserError(`The server answered with error ${status}.`)
  return key
}

const noServer = (url: string) => `There is no Flugpost server at ${new URL(url).host}.`
