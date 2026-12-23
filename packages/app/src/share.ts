import type { Article } from '@flugpost/core'

export interface ShareLink {
  name: string
  /** An address with {url}, {title} and {text} in it. */
  url: string
}

/** Services that take a link through an address, so nobody has to connect anything. */
export const shareLinks: ShareLink[] = [
  { name: 'Email', url: 'mailto:?subject={title}&body={text}%0A%0A{url}' },
  { name: 'WhatsApp', url: 'https://wa.me/?text={title}%20{url}' },
  { name: 'Telegram', url: 'https://t.me/share/url?url={url}&text={title}' },
  { name: 'Signal, SMS', url: 'sms:?&body={title}%20{url}' },
  { name: 'Mastodon', url: 'https://share.joinmastodon.org/#text={title}%20{url}' },
  { name: 'Bluesky', url: 'https://bsky.app/intent/compose?text={title}%20{url}' },
  { name: 'Threads', url: 'https://www.threads.net/intent/post?text={title}%20{url}' },
  { name: 'X', url: 'https://x.com/intent/post?text={title}&url={url}' },
  { name: 'LinkedIn', url: 'https://www.linkedin.com/sharing/share-offsite/?url={url}' },
  { name: 'Reddit', url: 'https://www.reddit.com/submit?url={url}&title={title}' },
  { name: 'Hacker News', url: 'https://news.ycombinator.com/submitlink?u={url}&t={title}' },
  { name: 'Wayback Machine', url: 'https://web.archive.org/save/{url}' },
]

export function shareUrl(
  { url: template }: ShareLink,
  { title, url, excerpt }: Pick<Article, 'title' | 'url' | 'excerpt'>,
): string {
  const values: Record<string, string> = { title, url: url ?? '', text: excerpt.slice(0, 500) }
  // The archive wants the address as it is.
  const isPath = /\/\{url\}$/.test(template)
  return template.replace(/\{(url|title|text)\}/g, (_, key: string) =>
    isPath && key === 'url' ? (values.url ?? '') : encodeURIComponent(values[key] ?? ''),
  )
}
