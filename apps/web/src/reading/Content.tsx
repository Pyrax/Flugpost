import { guessLanguage, linkCitations, readLink } from '@flugpost/app/content'
import { t } from '@flugpost/app/language'
import { type Element, fromMarkdown, type Node, type Source, toText } from '@flugpost/core'
import { ExternalLink, Play } from 'lucide-react'
import { createElement, Fragment, memo, type ReactNode, useMemo } from 'react'
import { pathOf, readRoute } from '../app/router.ts'
import { Picture } from './Picture.tsx'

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

const roomFor = (cell: Node[]) => (toText(cell).length > 30 ? 'sentence' : undefined)

function renderElement(element: Element, options: Options): ReactNode {
  const { tag, children, href, src, alt, title, lang, width, height, linethickness } = element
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
      return src && options.trusted ? (
        <Picture src={src} {...{ alt, title, width, height }} />
      ) : null
    case 'video':
      // biome-ignore lint/a11y/useMediaCaption: feeds do not send captions
      return src && options.trusted ? <video src={src} controls preload="none" /> : null
    case 'audio':
      // biome-ignore lint/a11y/useMediaCaption: feeds do not send captions
      return src && options.trusted ? <audio src={src} controls preload="none" /> : null
    case 'embed':
      // Players of other companies follow people around the web. They open only after a click, on their own page.
      return src && options.trusted ? <Embed src={src} /> : null
    case 'br':
      return <br />
    case 'hr':
      return <hr />
    case 'ol':
      return (
        <ol lang={lang} start={element.start} reversed={element.reversed}>
          {inside}
        </ol>
      )
    case 'table':
      return (
        <table>
          <tbody>{inside}</tbody>
        </table>
      )
    case 'td':
      return (
        <td lang={lang} className={roomFor(children)}>
          {inside}
        </td>
      )
    default:
      return createElement(tag, { lang, linethickness }, inside)
  }
}

/** The page of a player. The player alone would not open in the app of YouTube. */
function pageOf(src: string): string {
  const [, id] = src.match(/youtube(?:-nocookie)?\.com\/embed\/([\w-]*)/) ?? []
  if (id === undefined) return src
  const values = new URL(src).searchParams
  const list = values.get('list')
  const channel = values.get('channel')
  if (id === 'live_stream' && channel)
    return `https://www.youtube.com/channel/${encodeURIComponent(channel)}/live`
  if (id && !['live_stream', 'videoseries'].includes(id))
    return `https://www.youtube.com/watch?v=${id}`
  return list ? `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}` : src
}

function Embed({ src }: { src: string }) {
  const host = new URL(src).hostname.replace(/^www\./, '')
  const video = /youtube|vimeo/.test(host)
  return (
    <a href={pageOf(src)} target="_blank" rel="noopener noreferrer" className="embed">
      {video ? <Play className="size-5" /> : <ExternalLink className="size-5" />}
      {video ? t('Watch on {host}', { host }) : t('Open on {host}', { host })}
    </a>
  )
}

/** The article itself. Its HTML was turned into a small tree of known elements, so nothing in it can run. */
export const Content = memo(function Content({ nodes, lang }: { nodes: Node[]; lang?: string }) {
  return (
    <div className="prose" lang={lang} dir="auto">
      {render(nodes, { trusted: true })}
    </div>
  )
})

/** Only the words of a text, without its pictures and links. */
export const Words = ({ nodes, lang }: { nodes: Node[]; lang?: string }) => (
  <div className="prose" lang={lang} dir="auto">
    {render(nodes, { trusted: false })}
  </div>
)

/** Always the same list, so that a text without sources is read only once. */
const none: Source[] = []

/** A text written by AI, as Markdown. Citations such as [1] and links to articles and pages open inside the app. */
export const AiText = memo(function AiText({
  text,
  sources = none,
  small,
}: {
  text: string
  sources?: Source[]
  small?: boolean
}) {
  const nodes = useMemo(() => fromMarkdown(linkCitations(text, sources)), [text, sources])
  const link: LinkFor = (href) => {
    const target = readLink(href, sources)
    if (target && 'page' in target) return { href: pathOf(target.page) }
    return (
      target && {
        href: pathOf({ ...readRoute(), article: target.article }),
        label: target.source?.outlet,
        title: target.source?.title,
      }
    )
  }
  return (
    <div className={small ? 'prose prose-small' : 'prose'} lang={guessLanguage(text)} dir="auto">
      {render(nodes, { trusted: false, link })}
    </div>
  )
})
