import { complete } from '../address.ts'
import { type Context, UserError } from '../context.ts'
import { type Fields, fieldsOf } from '../fields.ts'
import { type HttpResponse, isAtHome, isUntrusted, noTrust } from '../http.ts'
import { hostIn, isHeldUp, isWebPage, signInFirst } from '../online.ts'
import { cut } from './texts.ts'
import type { Request } from './types.ts'

/** Returns every answer, also a refusal. The person typed this address, so it may be at home. */
export async function ask(
  { http }: Pick<Context, 'http'>,
  url: string,
  options: Parameters<Context['http']>[1] = {},
): Promise<HttpResponse> {
  // No request may have a name and a password in its address, so they move to the header where they belong.
  const [, start = '', login] = /^(\w+:\/\/)([^/?#]+)@/.exec(url) ?? []
  const address = login === undefined ? url : start + url.slice(start.length + login.length + 1)
  const headers = login === undefined ? options.headers : { ...loginOf(login), ...options.headers }
  try {
    return await http(address, { ...options, headers, own: true })
  } catch (error) {
    if (error instanceof UserError) throw error
    if (Object.values(headers ?? {}).some((value) => /[\u0100-\uffff]/.test(value)))
      throw new UserError(
        'The key or a header has a sign that cannot be sent, such as … or a curly quotation mark. Copy it again.',
      )
    const { host } = new URL(address)
    if (isUntrusted(error)) throw new UserError(noTrust(host))
    // The desktop app says cancelled, the others say timeout. The request may well have arrived.
    const isLate = /abort|cancel|timeout|timed out/i.test(String(error))
    throw new UserError(
      isLate ? `${host} did not answer in time.` : `${host} could not be reached.`,
    )
  }
}

/** The name and the password that someone wrote in front of an address. */
function loginOf(login: string) {
  const [user, ...password] = login.split(':').map((part) => {
    try {
      return decodeURIComponent(part)
    } catch {
      return part
    }
  })
  return basic(user, password.join(':'))
}

/** Sends one request and turns refusals into sentences. Without content and method, it only reads. */
export async function request(
  context: Context,
  url: string,
  { method, headers, json, form, body, expects, timeout }: Request = {},
): Promise<HttpResponse> {
  const [type, content] =
    json !== undefined
      ? ['application/json', JSON.stringify(json)]
      : form
        ? ['application/x-www-form-urlencoded', formOf(form)]
        : [undefined, body]
  const response = await ask(context, url, {
    method: method ?? (content === undefined ? 'GET' : 'POST'),
    headers: { ...(type ? { 'Content-Type': type } : {}), ...headers },
    body: content,
    timeout,
  })
  const { host } = new URL(url)
  // A page that answers instead of the service, such as a sign-in, looks like a success. Scripts of Google really do this.
  const isElsewhere =
    response.turnedToGet && !/\.googleusercontent\.com$/.test(new URL(response.url).hostname)
  // In a hotel, its page would count as sent. Some scripts answer with a page too, so another website is asked. That
  // says nothing about a script at home, which also works while the internet is gone.
  const isFromHome = isAtHome(url) && hostIn(response.url) === host
  if (response.ok && !isFromHome && isWebPage(response.text) && (await isHeldUp(context, url)))
    throw new UserError(signInFirst)
  if (isElsewhere)
    throw new UserError(`${host} leads to another address: ${response.url}. Enter that one.`)
  if (response.ok || [expects].flat().includes(response.status)) return response
  throw refusal(url, response)
}

/** Sends one request and reads the JSON that comes back. */
export const answerOf = async <T>(context: Context, url: string, options?: Request): Promise<T> =>
  parsed(await request(context, url, options))

export function refusal(url: string, { status, text }: HttpResponse): UserError {
  const { host } = new URL(url)
  // Todoist answers with 403 here, although nothing is wrong with the key.
  if (text.includes('MAX_ITEMS_LIMIT_REACHED'))
    return new UserError('Your Todoist inbox is full. Complete, move or delete some tasks there.')
  // GitHub does not tell whether a repository is missing or hidden from the token.
  if (status === 404 && host === 'api.github.com')
    return new UserError(
      'GitHub shows no such repository to this token. Check the name, and that the token has access to it.',
    )
  if (status === 401)
    return new UserError(`${host} did not accept the key or password${detailOf(text)}`)
  if (status === 403)
    return new UserError(
      `${host} does not allow this. Check the key and what it may do${detailOf(text)}`,
    )
  // Zapier answers like this when the address is right, but the Zap is off.
  if (status === 404 && host === 'hooks.zapier.com')
    return new UserError(
      'This Zap is switched off or was deleted. Switch it on in Zapier, or copy its address again.',
    )
  if (status === 404)
    return new UserError(
      `${host} knows nothing at this address. Check what you entered${detailOf(text)}`,
    )
  if (status === 405)
    return new UserError(
      `${host} does not take this kind of request at this address. Check what you entered${detailOf(text)}`,
    )
  // Elasticsearch also says 429 when its disk is full, and then its reason is what helps.
  if (status === 429 && !text.includes('cluster_block_exception'))
    return new UserError(`${host} wants fewer requests at a time${detailOf(text)}`)
  if (status === 507) return new UserError(`The storage of ${host} is full. Make some room there.`)
  // Apprise answers 424 when some of its services failed, see deliver.ts.
  return new UserError(
    `${host} answered with error ${status}${detailOf(text)}`,
    status === 424 ? 424 : 400,
  )
}

/** Where services put the reason of an error, the most helpful places first. */
const reasons =
  `message errorMessage error_description errorDescription errorMessages detail description errors error root_cause reason text msg errmsg
  err error_message title`.split(/\s+/)

/** Many services explain an error in JSON, as a text, in a list or for each field. */
export function detailOf(text: string): string {
  let said: string | undefined
  try {
    const answer = JSON.parse(text)
    // OpenProject says that there are several reasons, and lists them further inside.
    said = reasonOf(answer?._embedded?.errors) ?? reasonOf(answer)
    // PagerDuty only says "invalid" in the message, and names the field in a list beside it.
    const [cause] = [answer?.errors].flat()
    if (said && typeof cause === 'string' && cause !== said) said = `${said}: ${cause}`
    // n8n says here what to do, for example that a workflow is not active.
    if (said && typeof answer.hint === 'string') said += ` ${answer.hint}`
  } catch {
    // Some answer with one line of text, others with a whole page.
    said = /^[^<>{}\n]{3,200}$/.test(text.trim()) ? text.trim() : undefined
  }
  return said ? `: ${cut(said.replace(/\s+/g, ' ').trim(), 300)}` : '.'
}

function reasonOf(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') return value.trim().length > 2 ? value : undefined
  if (!value || typeof value !== 'object' || depth > 4) return
  const entries = value as Fields
  // Linear puts the text for people beside a technical one.
  const { userPresentableMessage: readable } = fieldsOf(entries.extensions)
  if (typeof readable === 'string' && readable.trim()) return readable
  const names = Object.keys(entries)
  const known = reasons.filter((name) => name in entries)
  // Lists have numbers as names, and some services name the field that is wrong.
  const isOpen = Array.isArray(value) || depth > 0
  for (const name of [...known, ...(isOpen ? names.filter((name) => !known.includes(name)) : [])]) {
    const reason = reasonOf(entries[name], depth + 1)
    if (reason) return known.includes(name) || Array.isArray(value) ? reason : `${name}: ${reason}`
  }
}

/** Writes a form or the end of an address, without what is undefined. */
export const formOf = (values: Record<string, string | undefined>) =>
  Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([key, value = '']) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')

export const parsed = <T>(response: HttpResponse): T => {
  try {
    return JSON.parse(response.text) as T
  } catch {
    throw new UserError('The service sent an answer that Flugpost does not understand.')
  }
}

/** Joins an address that a person typed with a path. What an app shows behind a # is no part of the server's address. */
export const at = (address: string, path: string) =>
  `${complete(address).replace(/#.*$/, '').replace(/\/+$/, '')}${path}`

export const bearer = (key = '') => ({ Authorization: `Bearer ${key}` })

export const toBase64 = (text: string) =>
  btoa(Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join(''))

export const basic = (user = '', password = '') => ({
  Authorization: `Basic ${toBase64(`${user}:${password}`)}`,
})

/** Finds what a person named in a list from the service. Names are rarely typed exactly. */
export const pick = <T>(list: T[] = [], name = '', nameOf: (entry: T) => string) => {
  const plain = (text: string) => text.trim().toLowerCase()
  return (
    list.find((entry) => plain(nameOf(entry)) === plain(name)) ??
    list.find((entry) => plain(nameOf(entry)).includes(plain(name)))
  )
}
