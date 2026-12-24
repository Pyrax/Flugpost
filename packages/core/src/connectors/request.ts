import { marked } from 'marked'
import { escapeHtml } from '../content/text.ts'
import { type Context, UserError } from '../context.ts'
import type { HttpResponse } from '../http.ts'
import type { Item, Request } from './types.ts'

/** Sends one request and turns refusals into sentences. */
export async function request(
  { http }: Context,
  url: string,
  { method = 'POST', headers = {}, json, form, body }: Request = {},
): Promise<HttpResponse> {
  const type =
    json !== undefined ? 'application/json' : form ? 'application/x-www-form-urlencoded' : undefined
  let response: HttpResponse
  try {
    response = await http(url, {
      method,
      // The person typed this address, so it may be at home.
      own: true,
      headers: { ...(type ? { 'Content-Type': type } : {}), ...headers },
      body: json !== undefined ? JSON.stringify(json) : form ? formOf(form) : body,
    })
  } catch (error) {
    if (error instanceof UserError) throw error
    throw new UserError(`${new URL(url).host} could not be reached.`)
  }
  if (response.ok) return response
  const { host } = new URL(url)
  const { status } = response
  throw new UserError(
    status === 401 || status === 403
      ? `${host} did not accept the key or password.`
      : status === 404
        ? `${host} knows nothing at this address. Check what you entered.`
        : status === 429
          ? `${host} wants fewer messages at a time.`
          : `${host} answered with error ${status}${detailOf(response.text)}`,
  )
}

/** Many services explain an error in JSON. */
function detailOf(text: string): string {
  const said = /"(?:message|error|description|detail|errmsg)"\s*:\s*"([^"]{3,200})"/.exec(text)?.[1]
  return said ? `: ${said}` : '.'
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
  `${(/^https?:\/\//i.test(address) ? address : `https://${address}`).replace(/\/+$/, '')}${path}`

export const bearer = (key = '') => ({ Authorization: `Bearer ${key}` })

export const toBase64 = (text: string) => {
  let binary = ''
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export const basic = (user = '', password = '') => ({
  Authorization: `Basic ${toBase64(`${user}:${password}`)}`,
})

export const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text

/** The note comes first, because it is what the person thought. */
export const withNote = (item: Item) => [item.note, item.text].filter(Boolean).join('\n\n')

/** A message without formatting, for services that only know text. */
export const plain = (item: Item, length = 3000) =>
  cut(
    [item.kind === 'summary' ? item.markdown : withNote(item), item.url]
      .filter(Boolean)
      .join('\n\n') || item.title,
    length,
  )

export const linked = (item: Item) =>
  item.url ? `[${item.title.replace(/[[\]]/g, '')}](${item.url})` : `**${item.title}**`

/** Finds what a person named in a list from the service. Names are rarely typed exactly. */
export const pick = <T>(list: T[] = [], name = '', nameOf: (entry: T) => string) => {
  const plain = (text: string) => text.trim().toLowerCase()
  return (
    list.find((entry) => plain(nameOf(entry)) === plain(name)) ??
    list.find((entry) => plain(nameOf(entry)).includes(plain(name)))
  )
}

/** For services that know neither Markdown nor plain text. */
export const toHtml = (item: Item) =>
  marked
    // The articles come from the web, so their Markdown must not bring HTML along.
    .parse(escapeHtml(asMarkdown(item)).replaceAll('&gt; ', '> '), { async: false })
    // Confluence reads XML, where every tag has to be closed.
    .replace(/<(img|br|hr|input)\b([^>]*?)\s*\/?>/g, '<$1$2 />')

/** The article as Markdown with a link to where it came from. */
export const asMarkdown = (item: Item) =>
  [
    item.url && `[${item.outlet || new URL(item.url).host}](${item.url})`,
    item.note && `> ${item.note.replace(/\n/g, '\n> ')}`,
    item.markdown || item.text,
  ]
    .filter(Boolean)
    .join('\n\n')
