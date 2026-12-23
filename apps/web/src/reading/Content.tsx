import { t } from '@flugpost/app/language'
import { type Element, fromMarkdown, type Node, parseContent, type Source } from '@flugpost/core'
import { ExternalLink, Play } from 'lucide-react'
import { createElement, Fragment, type ReactNode, useMemo } from 'react'
import { pathOf, type Route, readRoute } from '../app/router.ts'

type LinkFor = (href: string) => { href: string; label?: string; title?: string } | undefined

interface Options {
  /** AI texts show no pictures and no links to addresses the AI made up. */
  trusted: boolean
  link?: LinkFor
}

const render = (nodes: Node[], options: Options): ReactNode =>
  nodes.map((node, index) => (
    // The tree is built once from a finished text, so the position is a stable key.
    // biome-ignore lint/suspicious/noArrayIndexKey: see above
    <Fragment key={index}>
      {typeof node === 'string' ? node : renderElement(node, options)}
    </Fragment>
  ))

function renderElement(element: Element, options: Options): ReactNode {
  const { tag, children, href, src, alt, title, lang } = element
  const inside = render(children, options)
  switch (tag) {
    case 'a': {
      const target = href && options.link?.(href)
      if (target)
        return (
          <a href={target.href} title={target.title} className={target.label ? 'cite' : undefined}>
            {target.label ?? inside}
          </a>
        )
      if (!href || !options.trusted) return inside
      return (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {inside}
        </a>
      )
    }
    case 'img':
      if (!options.trusted) return null
      return (
        <img
          src={src}
          alt={alt ?? ''}
          title={title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={(event) => {
            event.currentTarget.hidden = true
          }}
        />
      )
    case 'video':
      // biome-ignore lint/a11y/useMediaCaption: feeds do not send captions
      return src ? <video src={src} controls preload="none" /> : null
    case 'audio':
      // biome-ignore lint/a11y/useMediaCaption: feeds do not send captions
      return src ? <audio src={src} controls preload="none" /> : null
    case 'embed':
      // Players of other companies follow people around the web. They open only after a click, on their own page.
      return src ? <Embed src={src} /> : null
    case 'br':
      return <br />
    case 'hr':
      return <hr />
    case 'table':
      return (
        <table>
          <tbody>{inside}</tbody>
        </table>
      )
    default:
      return createElement(tag, lang ? { lang } : null, inside)
  }
}

function Embed({ src }: { src: string }) {
  const host = new URL(src).hostname.replace(/^www\./, '')
  const video = /youtube|vimeo/.test(host)
  const id = src.match(/youtube(?:-nocookie)?\.com\/embed\/([\w-]+)/)?.[1]
  return (
    <a
      href={id ? `https://www.youtube.com/watch?v=${id}` : src}
      target="_blank"
      rel="noopener noreferrer"
      className="embed"
    >
      {video ? <Play className="size-5" /> : <ExternalLink className="size-5" />}
      {video ? t('Watch on {host}', { host }) : t('Open on {host}', { host })}
    </a>
  )
}

/** The article itself. Its HTML was turned into a small tree of known elements, so nothing in it can run. */
export function Content({
  html,
  baseUrl,
  skipImage,
}: {
  html: string
  baseUrl: string | null
  skipImage?: string | null
}) {
  const nodes = useMemo(() => {
    const all = parseContent(html, baseUrl)
    return skipImage ? withoutImage(all, skipImage) : all
  }, [html, baseUrl, skipImage])
  return <div className="prose">{render(nodes, { trusted: true })}</div>
}

const pathname = (url: string) => {
  try {
    return new URL(url).pathname
  } catch {
    return url
  }
}

/** Many articles start with the photo that is already shown above the title. */
function withoutImage(nodes: Node[], url: string): Node[] {
  const path = pathname(url)
  const isSame = (node: Node | undefined): boolean =>
    typeof node === 'object' &&
    ((node.tag === 'img' && Boolean(node.src) && pathname(node.src ?? '') === path) ||
      (['figure', 'p', 'a'].includes(node.tag) &&
        node.children.length <= 2 &&
        isSame(node.children.find((child) => typeof child === 'object'))))
  const at = nodes.slice(0, 3).findIndex(isSame)
  return at < 0 ? nodes : nodes.filter((_, index) => index !== at)
}

const openArticle = (article: string) => pathOf({ ...currentList(), article })
const currentList = (): Route => {
  const { view, id } = readRoute()
  return { view, id }
}

/** A text written by AI, as Markdown. Citations such as [1] and links to articles open inside the app. */
export function AiText({
  text,
  sources = [],
  small,
}: {
  text: string
  sources?: Source[]
  small?: boolean
}) {
  const nodes = useMemo(() => fromMarkdown(linkCitations(text, sources)), [text, sources])
  const link: LinkFor = (href) => {
    const cite = href.match(/^https:\/\/cite\.invalid\/(\d+)$/)?.[1]
    if (cite) {
      const source = sources[Number(cite) - 1]
      return source
        ? {
            href: openArticle(source.id),
            label: source.outlet,
            title: source.title,
          }
        : undefined
    }
    const article = href.match(/^https:\/\/article\.invalid\/(.+)$/)?.[1]
    return article ? { href: openArticle(decodeURIComponent(article)) } : undefined
  }
  return (
    <div className={small ? 'prose prose-small' : 'prose'}>
      {render(nodes, { trusted: false, link })}
    </div>
  )
}

/** The content parser only lets web addresses pass, so links inside the app travel under two reserved names. */
const linkCitations = (text: string, sources: Source[]) =>
  text
    .replace(
      /\]\(article:([^)\s]+)\)/g,
      (_, id) => `](https://article.invalid/${encodeURIComponent(id)})`,
    )
    .replace(/\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g, (match, list: string) => {
      const numbers = list.split(',').map((entry) => Number(entry.trim()))
      return numbers.every((entry) => sources[entry - 1])
        ? numbers.map((entry) => `[${entry}](https://cite.invalid/${entry})`).join('')
        : match
    })
