import { parseHTML } from 'linkedom'
import { isSensible } from '../content/nesting.ts'
import { safeUrl } from '../content/nodes.ts'
import { escapeHtml } from '../content/text.ts'
import { normalize, type ParsedArticle, type ParsedFeed } from './parse.ts'

export const isChannel = (url: string) => new URL(url).hostname === 't.me'

const pictureOf = (element: Element | null) =>
  /url\(['"]?([^'")]+)/.exec(element?.getAttribute('style') ?? '')?.[1]

/** Reads the page that Telegram shows of every public channel, so nobody needs an account or a bot. */
export function parseChannel(html: string, url: string, now = Date.now()): ParsedFeed {
  if (!isSensible(html)) throw new Error('This page is too large to be read.')
  const { document } = parseHTML(html)
  const text = (selector: string) => document.querySelector(selector)?.textContent?.trim() ?? ''
  const posts = [...document.querySelectorAll('[data-post]')] as unknown as Element[]
  const articles = posts.flatMap((post) => toArticle(post, now) ?? []).reverse()
  if (articles.length === 0)
    throw new Error('There is no public channel with this name, or it shows no posts on the web.')
  return {
    title: text('.tgme_channel_info_header_title') || new URL(url).pathname.replace('/s/', '@'),
    description: text('.tgme_channel_info_description') || undefined,
    siteUrl: url.replace('/s/', '/'),
    iconUrl: safeUrl(
      document.querySelector('.tgme_page_photo_image img')?.getAttribute('src') ?? undefined,
      url,
    ),
    articles,
  }
}

/** What a post without words is called. */
function nameOf(post: Element, hasPicture: boolean): string | undefined {
  const name = post
    .querySelector('.tgme_widget_message_poll_question, .tgme_widget_message_document_title')
    ?.textContent?.trim()
  if (name) return name
  if (post.querySelector('.tgme_widget_message_video_player')) return 'Video'
  if (post.querySelector('.tgme_widget_message_voice')) return 'Voice message'
  return hasPicture ? 'Photo' : undefined
}

function toArticle(post: Element, now: number): ParsedArticle | undefined {
  const id = post.getAttribute('data-post')
  // A post that answers another one quotes it above, in an element of the same kind.
  const body = [...post.querySelectorAll('.tgme_widget_message_text')]
    .filter((element) => !element.closest('.tgme_widget_message_reply'))
    .at(-1)
  const photos = [
    ...post.querySelectorAll('.tgme_widget_message_photo_wrap, .tgme_widget_message_video_thumb'),
  ].flatMap((element) => pictureOf(element) ?? [])
  const link = post.querySelector('a.tgme_widget_message_link_preview')
  const linked = link?.querySelector('.link_preview_title')?.textContent?.trim()
  const address = link?.getAttribute('href')
  const named = linked ?? nameOf(post, photos.length > 0)
  if (!id || (!body?.innerHTML && !named)) return undefined
  // Hashtags lead to a search in the channel, with an address that only works on its page.
  const html = (body?.innerHTML ?? '').replaceAll(
    'href="?q=',
    `href="https://t.me/s/${id.split('/')[0]}?q=`,
  )
  // Many channels write a headline in the first line.
  const [first = '', ...more] = html.split(/<br\s*\/?>/)
  const headline = first.replace(/<[^>]+>/g, '').trim()
  return normalize(
    {
      guid: id,
      url: `https://t.me/${id}`,
      title:
        more.length > 0 && headline.length > 3 && headline.length <= 140
          ? first.replace(/<[^>]+>/g, '')
          : html
            ? undefined
            : named,
      content: [
        ...photos.map((url) => `<img src="${escapeHtml(url)}">`),
        html && `<p>${html}</p>`,
        address && linked && `<p><a href="${escapeHtml(address)}">${escapeHtml(linked)}</a></p>`,
      ]
        .filter(Boolean)
        .join(''),
      image: { url: photos[0] ?? pictureOf(link?.querySelector('.link_preview_image') ?? null) },
      date: post.querySelector('time[datetime]')?.getAttribute('datetime') ?? undefined,
    },
    'https://t.me/',
    now,
  )
}
