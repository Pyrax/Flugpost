import { linkCitations, readLink } from '@flugpost/app/content'
import { t } from '@flugpost/app/language'
import { type Element, fromMarkdown, type Node, type Source } from '@flugpost/core'
import { ExternalLink, Play } from 'lucide'
import { Fragment, memo, type ReactNode, useMemo, useState } from 'react'
import { navigate, readRoute } from '../router.ts'
import { Button, cx } from '../ui/index.tsx'
import { openLink } from './actions.ts'

interface Options {
  /** AI texts show no pictures and no links to addresses the AI made up. */
  trusted: boolean
  sources: Source[]
  small?: boolean
  /** Without dots before the entries of a list. */
  bare?: boolean
}

const inlineTags = new Set(['a', 'strong', 'em', 's', 'sub', 'sup', 'mark', 'code', 'br'])
const isInline = (node: Node): boolean =>
  typeof node === 'string' || (inlineTags.has(node.tag) && node.children.every(isInline))

/** Lynx keeps every space and line break of a text, while HTML joins them to one space. */
const joinSpaces = (nodes: Node[]): Node[] => {
  let ends = true
  const walk = (list: Node[]): Node[] =>
    list.flatMap((node): Node[] => {
      if (typeof node !== 'string') {
        if (node.tag === 'br') {
          ends = true
          return [node]
        }
        return [{ ...node, children: walk(node.children) }]
      }
      let text = node.replace(/\s+/g, ' ')
      if (ends) text = text.trimStart()
      if (text) ends = text.endsWith(' ')
      return text ? [text] : []
    })
  return walk(nodes)
}

function Inline({ nodes, options }: { nodes: Node[]; options: Options }): ReactNode {
  return nodes.map((node, index) => (
    // The tree is built once from a finished text, so the position is a stable key.
    // biome-ignore lint/suspicious/noArrayIndexKey: see above
    <Fragment key={index}>
      {typeof node === 'string' ? node : <InlineElement element={node} options={options} />}
    </Fragment>
  ))
}

function InlineElement({ element, options }: { element: Element; options: Options }): ReactNode {
  const { tag, children, href } = element
  const inside = <Inline nodes={children} options={options} />
  switch (tag) {
    case 'br':
      return '\n'
    case 'a': {
      if (!href) return inside
      const target = readLink(href, options.sources)
      if (target) {
        const { view, id } = readRoute()
        return (
          <text
            className={target.source ? 'text-cite text-xs' : 'text-accent underline'}
            bindtap={() => navigate({ view, id, article: target.article })}
          >
            {target.source ? ` ${target.source.outlet}` : inside}
          </text>
        )
      }
      if (!options.trusted) return inside
      return (
        <text className="text-accent" bindtap={() => openLink(href)}>
          {inside}
        </text>
      )
    }
    case 'strong':
      return <text className="font-strong">{inside}</text>
    case 'em':
      return <text className="italic">{inside}</text>
    case 's':
      return <text className="line-through">{inside}</text>
    case 'mark':
      return <text className="bg-accent-soft">{inside}</text>
    case 'code':
      return <text className="mono bg-soft">{inside}</text>
    default:
      return <text className="text-xs">{inside}</text>
  }
}

function Paragraph({
  nodes,
  options,
  className,
}: {
  nodes: Node[]
  options: Options
  className?: string
}) {
  const joined = useMemo(() => joinSpaces(nodes), [nodes])
  if (joined.length === 0) return null
  return (
    <text
      className={cx(options.small ? 'text-base leading-normal' : 'text-prose', className)}
      text-selection={!options.small}
      flatten={false}
    >
      <Inline nodes={joined} options={options} />
    </text>
  )
}

/** Blocks below each other. Loose texts between them become paragraphs of their own. */
function Blocks({ nodes, options }: { nodes: Node[]; options: Options }): ReactNode {
  const groups = useMemo(() => {
    const list: (Node[] | Element)[] = []
    let run: Node[] = []
    const flush = () => {
      if (run.some((node) => typeof node !== 'string' || node.trim())) list.push(run)
      run = []
    }
    for (const node of nodes) {
      if (isInline(node)) run.push(node)
      else {
        flush()
        list.push(node as Element)
      }
    }
    flush()
    return list
  }, [nodes])
  return groups.map((group, index) =>
    Array.isArray(group) ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the text never changes its order
      <Paragraph key={index} nodes={group} options={options} />
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: the text never changes its order
      <Block key={index} element={group} options={options} />
    ),
  )
}

function Block({ element, options }: { element: Element; options: Options }): ReactNode {
  const { tag, children, src, href } = element
  const inside = <Blocks nodes={children} options={options} />
  switch (tag) {
    case 'h2':
    case 'h3':
    case 'h4':
      return (
        <text
          className={cx(
            'mt-3 font-head text-ink leading-head',
            tag === 'h2' && !options.small ? 'text-2xl' : tag === 'h3' ? 'text-xl' : 'text-lg',
          )}
          accessibility-traits="header"
        >
          <Inline nodes={joinSpaces(children)} options={options} />
        </text>
      )
    case 'ul':
    case 'ol':
      if (options.bare)
        return (
          <view className="flex flex-col gap-3">
            <Blocks nodes={children} options={options} />
          </view>
        )
      return (
        <view className={cx('flex flex-col', options.small ? 'gap-1.5' : 'gap-2.5')}>
          {children
            .filter((child): child is Element => typeof child === 'object')
            .map((child, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the text never changes its order
              <view key={index} className="flex flex-row">
                <text
                  className={cx(
                    'text-muted',
                    options.small ? 'text-base leading-normal' : 'text-prose',
                  )}
                  style={{ width: tag === 'ol' ? '1.75rem' : '1.2rem' }}
                >
                  {tag === 'ol' ? `${index + 1}.` : '•'}
                </text>
                <view className="flex min-w-0 flex-1 flex-col gap-2">
                  <Blocks nodes={child.tag === 'li' ? child.children : [child]} options={options} />
                </view>
              </view>
            ))}
        </view>
      )
    case 'blockquote':
      return <view className="flex flex-col gap-3 border-accent border-l-2 pl-4">{inside}</view>
    case 'pre':
      return (
        <scroll-view scroll-orientation="horizontal" className="rounded-ui bg-soft">
          <text className="mono p-3.5 text-ink text-sm leading-snug">{plain(children)}</text>
        </scroll-view>
      )
    case 'figure':
      return <view className="flex flex-col gap-2">{inside}</view>
    case 'figcaption':
      return (
        <text className="text-muted text-sm leading-snug">
          <Inline nodes={joinSpaces(children).filter(isInline)} options={options} />
        </text>
      )
    case 'img':
      return options.trusted && src ? <Picture image={element} /> : null
    case 'a':
      // A picture or a whole block inside a link.
      return href && options.trusted ? (
        <view className="flex flex-col gap-2" bindtap={() => openLink(href)}>
          {inside}
        </view>
      ) : (
        inside
      )
    case 'table':
      return <Table rows={rowsOf(children)} options={options} />
    case 'video':
    case 'audio':
    case 'embed':
      return src && options.trusted ? <Embed src={src} /> : null
    case 'hr':
      return <view className="my-2 bg-line" style={{ height: '1px' }} />
    default:
      return inside
  }
}

const plain = (nodes: Node[]): string =>
  nodes.map((node) => (typeof node === 'string' ? node : plain(node.children))).join('')

const rowsOf = (nodes: Node[]): Element[] =>
  nodes.flatMap((node) =>
    typeof node === 'string' ? [] : node.tag === 'tr' ? [node] : rowsOf(node.children),
  )

function Table({ rows, options }: { rows: Element[]; options: Options }) {
  const wide = Math.max(0, ...rows.map(({ children }) => children.length)) > 3
  const table = (
    <view className="flex flex-col border-line border-t">
      {rows.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the table never changes its order
        <view key={index} className="flex flex-row gap-3 border-line border-b py-2">
          {row.children
            .filter((cell): cell is Element => typeof cell === 'object')
            .map((cell, at) => (
              <text
                // biome-ignore lint/suspicious/noArrayIndexKey: the table never changes its order
                key={at}
                className={cx(
                  'text-ink text-sm leading-snug',
                  cell.tag === 'th' && 'font-strong',
                  !wide && 'min-w-0 flex-1',
                )}
                style={wide ? { width: '8.5rem', flexShrink: 0 } : {}}
              >
                <Inline nodes={joinSpaces(cell.children).filter(isInline)} options={options} />
              </text>
            ))}
        </view>
      ))}
    </view>
  )
  return wide ? <scroll-view scroll-orientation="horizontal">{table}</scroll-view> : table
}

/** A picture inside a text. It is loaded shortly before someone gets there, so a long article costs little data. */
function Picture({ image: { src, alt, width, height } }: { image: Element }) {
  const [state, setState] = useState<'far' | 'near' | 'broken'>(__WEB__ ? 'near' : 'far')
  if (state === 'broken') return null
  // With its size known, its place is there before the picture is, and the text below never jumps.
  const size =
    width && height
      ? { aspectRatio: Number(width) / Number(height), width: '100%', maxWidth: `${width}px` }
      : undefined
  return state === 'far' ? (
    <view
      className="w-full rounded-ui bg-soft"
      style={size ?? { height: '200px' }}
      exposure-id={src}
      enable-exposure-ui-margin={true}
      exposure-ui-margin-top="900px"
      exposure-ui-margin-bottom="300px"
      binduiappear={() => setState('near')}
    />
  ) : (
    <image
      src={src}
      auto-size={!size}
      mode="aspectFit"
      className="w-full rounded-ui"
      style={size}
      accessibility-label={alt}
      binderror={() => setState('broken')}
    />
  )
}

/** Players of other companies follow people around the web. They open only after a tap, on their own page. */
function Embed({ src }: { src: string }) {
  const host = src.match(/^https?:\/\/(?:www\.)?([^/]+)/)?.[1] ?? src
  const id = src.match(/youtube(?:-nocookie)?\.com\/embed\/([\w-]+)/)?.[1]
  const video = /youtube|vimeo/.test(host)
  return (
    <Button
      icon={video ? Play : ExternalLink}
      onTap={() => openLink(id ? `https://www.youtube.com/watch?v=${id}` : src)}
    >
      {video ? t('Watch on {host}', { host }) : t('Open on {host}', { host })}
    </Button>
  )
}

const none: Source[] = []
const trusted: Options = { trusted: true, sources: none }

/** The article itself. Its HTML was turned into a small tree of known elements, so nothing in it can run. */
export const Content = memo(({ nodes }: { nodes: Node[] }) => (
  <view className="flex flex-col gap-4 text-ink">
    <Blocks nodes={nodes} options={trusted} />
  </view>
))

/** A text written by AI, as Markdown. Citations such as [1] and links to articles open inside the app. */
export function AiText({
  text,
  sources = none,
  small,
  bare,
  className,
}: {
  text: string
  sources?: Source[]
  small?: boolean
  bare?: boolean
  className?: string
}) {
  const nodes = useMemo(() => fromMarkdown(linkCitations(text, sources)), [text, sources])
  return (
    <view className={cx('flex flex-col', small ? 'gap-2.5' : 'gap-4', className ?? 'text-ink')}>
      <Blocks nodes={nodes} options={{ trusted: false, sources, small, bare }} />
    </view>
  )
}
