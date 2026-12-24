import { complete } from '../address.ts'
import { type Context, UserError } from '../context.ts'
import type { HttpResponse } from '../http.ts'
import { cut } from './texts.ts'
import type { Request } from './types.ts'

/** Returns every answer, also a refusal. The person typed this address, so it may be at home. */
export async function ask(
  { http }: Pick<Context, 'http'>,
  url: string,
  options: Parameters<Context['http']>[1] = {},
): Promise<HttpResponse> {
  try {
    return await http(url, { ...options, own: true })
  } catch (error) {
    if (error instanceof UserError) throw error
    throw new UserError(`${new URL(url).host} could not be reached.`)
  }
}

/** Sends one request and turns refusals into sentences. */
export async function request(
  { http }: Context,
  url: string,
  { method = 'POST', headers = {}, json, form, body }: Request = {},
): Promise<HttpResponse> {
  const type =
    json !== undefined ? 'application/json' : form ? 'application/x-www-form-urlencoded' : undefined
  const response = await ask({ http }, url, {
    method,
    headers: { ...(type ? { 'Content-Type': type } : {}), ...headers },
    body: json !== undefined ? JSON.stringify(json) : form ? formOf(form) : body,
  })
  const { host } = new URL(url)
  // A page that answers instead of the service, such as a sign-in, looks like a success. Scripts of Google really do this.
  if (response.turnedToGet && !/\.googleusercontent\.com$/.test(new URL(response.url).hostname))
    throw new UserError(`${host} leads to another address: ${response.url}. Enter that one.`)
  if (response.ok) return response
  throw refusal(url, response)
}

export function refusal(url: string, { status, text }: HttpResponse): UserError {
  const { host } = new URL(url)
  if (status === 401)
    return new UserError(`${host} did not accept the key or password${detailOf(text)}`)
  if (status === 403)
    return new UserError(
      `${host} does not allow this. Check the key and what it may do${detailOf(text)}`,
    )
  if (status === 404)
    return new UserError(
      `${host} knows nothing at this address. Check what you entered${detailOf(text)}`,
    )
  if (status === 429) return new UserError(`${host} wants fewer messages at a time.`)
  return new UserError(`${host} answered with error ${status}${detailOf(text)}`)
}

/** Where services put the reason of an error, the most helpful places first. */
const reasons =
  `message error_description errorMessages detail description errors error root_cause reason text msg errmsg
  error_message title`.split(/\s+/)

/** Many services explain an error in JSON, as a text, in a list or for each field. */
export function detailOf(text: string): string {
  let said: string | undefined
  try {
    said = reasonOf(JSON.parse(text))
  } catch {
    // Some answer with one line of text, others with a whole page.
    said = /^[^<>{}\n]{3,200}$/.test(text.trim()) ? text.trim() : undefined
  }
  return said ? `: ${cut(said.replace(/\s+/g, ' ').trim(), 300)}` : '.'
}

function reasonOf(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') return value.trim().length > 2 ? value : undefined
  if (!value || typeof value !== 'object' || depth > 4) return
  const entries = value as Record<string, unknown>
  const names = Object.keys(entries)
  const known = reasons.filter((name) => name in entries)
  // Lists have numbers as names, and some services name the field that is wrong.
  const isOpen = Array.isArray(value) || depth > 0
  for (const name of [...known, ...(isOpen ? names.filter((name) => !known.includes(name)) : [])]) {
    const reason = reasonOf(entries[name], depth + 1)
    if (reason) return known.includes(name) || Array.isArray(value) ? reason : `${name}: ${reason}`
  }
}

export const formOf = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')

export const parsed = <T>(response: HttpResponse): T => {
  try {
    return JSON.parse(response.text) as T
  } catch {
    throw new UserError('The service sent an answer that Flugpost does not understand.')
  }
}

/** Joins an address that a person typed with a path. */
export const at = (address: string, path: string) =>
  `${complete(address).replace(/\/+$/, '')}${path}`

export const bearer = (key = '') => ({ Authorization: `Bearer ${key}` })

export const toBase64 = (text: string) => {
  let binary = ''
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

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
