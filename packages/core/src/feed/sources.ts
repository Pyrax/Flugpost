import { development } from './sources/development.ts'
import { interests } from './sources/interests.ts'
import { media } from './sources/media.ts'
import { news } from './sources/news.ts'
import { social } from './sources/social.ts'
import { encode, type FeedSource } from './sources/types.ts'

export const sources: FeedSource[] = [...news, ...media, ...social, ...development, ...interests]

const countries: Record<string, string> = { en: 'US', de: 'DE', fr: 'FR', es: 'ES' }

function fill(address: string, match: RegExpExecArray, language: string): string {
  const [, query = ''] = address.split('?')
  return address
    .replaceAll('$language', language)
    .replaceAll('$country', countries[language] ?? 'US')
    .replace(/\$(\d)/g, (mark, group) => {
      const value = (match[Number(group)] ?? '').trim()
      return query.includes(mark) ? encode(safelyDecoded(value)) : value.replace(/\s/g, '%20')
    })
}

const safelyDecoded = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The address for what someone typed at a service. */
export function addressAt(
  { rules = [], prepare = (text) => text }: FeedSource,
  text: string,
  language = 'en',
): string | undefined {
  for (const [pattern, address] of rules) {
    const match = pattern.exec(prepare(text.trim()))
    if (match) return fill(address, match, language)
  }
  return undefined
}

/** The address that is written somewhere in a page of the service. */
export function addressInside({ inside }: FeedSource, page: string): string | undefined {
  const match = inside?.[0].exec(page)
  return inside && match ? fill(inside[1], match, 'en') : undefined
}

/** The service a pasted link belongs to. */
export function sourceOf(url: string): FeedSource | undefined {
  const { hostname, pathname } = new URL(url)
  const host = hostname.replace(/^www\./, '')
  return pathname.length > 1 || /\.(substack\.com|tumblr\.com|t\.me)$/.test(host)
    ? sources.find((source) => source.host?.test(host))
    : undefined
}

/** The service behind a short form such as r/linux or @name@server. */
export const sourceOfShort = (text: string) => sources.find(({ short }) => short?.test(text.trim()))
