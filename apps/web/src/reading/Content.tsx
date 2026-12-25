import { guessLanguage, linkCitations, readLink } from '@flugpost/app/content'
import { inRows, type Pairs, type Rows } from '@flugpost/app/gallery'
import { t } from '@flugpost/app/language'
import { type Element, fromMarkdown, type Node, type Source, toText } from '@flugpost/core'
import { withoutEndless } from '@flugpost/core/content/endless'
import { ExternalLink, Play } from 'lucide-react'
import { createElement, Fragment, memo, type ReactNode, useMemo } from 'react'
import { pathOf, readRoute } from '../app/router.ts'
import { PhotoRow } from './PhotoRow.tsx'
import { Picture } from './Picture.tsx'
import { Player } from './Player.tsx'

type LinkFor = (href: string) => { href: string; label?: string; title?: string } | undefined

interface Options {
  /** AI texts show no pictures and no links to addresses the AI made up. */
  trusted: boolean
  link?: LinkFor
  /** Which photos stand side by side. */
  pairs?: Pairs
  /** The level of the heading above this text, for screen readers. Those in it are below that one. */
  level?: number
}

const isPlayer = (node: Node | Rows): node is Element => /^(audio|video)$/.test(Object(node).tag)

const soundIn = (node: Node | Rows, index: number, nodes: (Node | Rows)[]) => {
  if (!isPlayer(node)) return undefined
  const isFirst = nodes.findIndex((other) => Object(other).src === node.src) === index
  return isFirst ? node.src : undefined
}

const render = (nodes: (Node | Rows)[], options: Options): ReactNode =>
  nodes.map((node, index) => (
    // The position is a stable key until the whole article arrives. A podcast that plays by then goes on.
    <Fragment key={soundIn(node, index, nodes) ?? index}>
      {typeof node === 'string'
        ? node
        : Array.isArray(node)
          ? renderGallery(node, options)
          : renderElement(node, options)}
    </Fragment>
  ))

const renderGallery = (rows: Rows, options: Options) => (
  <div className="grid grid-cols-1 gap-2">
    {rows.map((row, index) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: photos stay in their place
      <PhotoRow key={index} photos={row}>
        {row.map((photo) => renderElement(photo, options))}
      </PhotoRow>
    ))}
  </div>
)

const roomFor = (cell: Node[]) => (toText(cell).length > 30 ? 'sentence' : undefined)

/** What has a sign, a line or its beginning at one side. In an article of the other direction, it is on the other one. */
const sided = new Set<Element['tag']>(['ul', 'ol', 'blockquote', 'pre'])

/** Links to a place in the same article lead there, see jumps.ts. */
function renderLink({ href, goal, id, lang }: Element, inside: ReactNode, options: Options) {
  const target = href && options.link?.(href)
  if (target)
    return (
      <a href={target.href} title={target.title} className={target.label ? 'cite' : undefined}>
        {target.label ?? inside}
      </a>
    )
  if (!options.trusted) return inside
  // In an email. Without an address, only jumps.ts knows where it leads.
  if (!href && goal)
    return (
      // biome-ignore lint/a11y/useValidAnchor: a button would not break into lines like the words around it
      <a role="link" tabIndex={0} lang={lang} data-place={id} data-goal={goal}>
        {inside}
      </a>
    )
  if (!href) return id ? <span data-place={id}>{inside}</span> : inside
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      lang={lang}
      data-place={id}
      data-goal={goal}
    >
      {inside}
    </a>
  )
}

function renderElement(element: Element, options: Options): ReactNode {
  const { tag, children, src, alt, title, lang, width, height, linethickness } = element
  const isFrame = tag === 'figure'
  const inside = render(isFrame ? inRows(children, options.pairs, true) : children, options)
  const common = {
    lang,
    dir: sided.has(tag) ? 'auto' : undefined,
    'data-place': options.trusted ? element.id : undefined,
  }
  switch (tag) {
    case 'a':
      return renderLink(element, inside, options)
    case 'img':
      return src && options.trusted ? (
        <Picture src={src} {...{ alt, title, width, height }} />
      ) : null
    case 'video':
    case 'audio':
      return src && options.trusted ? <Player tag={tag} src={src} /> : null
    case 'embed':
      // Players of other companies follow people around the web. They open only after a click, on their own page.
      return src && options.trusted ? <Embed src={src} /> : null
    case 'br':
      return <br />
    case 'hr':
      return <hr />
    case 'ol':
      return (
        <ol {...common} start={element.start} reversed={element.reversed}>
          {inside}
        </ol>
      )
    case 'table':
      return (
        <table {...common}>
          <tbody>{inside}</tbody>
        </table>
      )
    case 'td':
      return (
        <td {...common} className={roomFor(children)}>
          {inside}
        </td>
      )
    case 'h2':
    case 'h3':
    case 'h4':
      return createElement(
        tag,
        { ...common, 'aria-level': options.level && options.level + Number(tag[1]) - 1 },
        inside,
      )
    default: {
      // A paragraph cannot hold the menu below a player.
      const name = tag === 'p' && children.some(isPlayer) ? 'div' : tag
      return createElement(name, { ...common, linethickness }, inside)
    }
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
export const Content = memo(function Content({
  nodes,
  lang,
  pairs,
}: Pick<Options, 'pairs'> & { nodes: Node[]; lang?: string }) {
  return (
    // Some feeds send no text at all. Then there must be no gap above what comes from the website.
    <div className="prose empty:hidden" lang={lang} dir="auto">
      {render(inRows(nodes, pairs), { trusted: true, pairs })}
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
  level,
}: {
  text: string
  sources?: Source[]
  small?: boolean
  level?: number
}) {
  // An answer from before, or from another device, may hold an endless row of the same signs.
  const nodes = useMemo(
    () => fromMarkdown(linkCitations(withoutEndless(text), sources)),
    [text, sources],
  )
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
      {render(nodes, { trusted: false, link, level })}
    </div>
  )
})
