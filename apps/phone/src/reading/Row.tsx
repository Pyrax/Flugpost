import { clock, plural, shortTime, t } from '@flugpost/app/language'
import type { ArticleRow, Settings } from '@flugpost/core'
import { runOnBackground, useMainThreadRef } from '@lynx-js/react'
import type { MainThread } from '@lynx-js/types'
import { Bookmark, BookmarkX, Mail, MailOpen } from 'lucide'
import { memo, type ReactNode } from 'react'
import { cx, Icon, Photo, Tap } from '../ui/index.tsx'

/** Normal spaces would be joined to one. */
const gap = '\u00A0\u00A0 '

type Part = { text: string; look?: string } | false | '' | 0 | undefined

const Parts = ({ parts, className }: { parts: Part[]; className: string }) => {
  const list = parts.filter((entry) => typeof entry === 'object')
  return list.length === 0 ? null : (
    <text className={className}>
      {list.map(({ text, look }, index) => (
        <text key={text} className={look}>
          {index > 0 ? `${gap}${text}` : text}
        </text>
      ))}
    </text>
  )
}

/** Keeps a few words on one line. */
const whole = (text: string) => text.replaceAll(' ', '\u00a0')

/** Outlet, time and everything special about an article, in one line. How long it takes to read stands at its end. */
export function Meta({
  article,
  outlet,
  alert,
  time = true,
  minutes,
  form = 'line',
  className = 'text-muted',
}: {
  article: ArticleRow
  outlet: string | undefined
  alert?: boolean
  /** Under the heading of a day, the clock is enough. */
  time?: boolean | 'clock'
  minutes?: boolean
  /** With "apart", the reading time stands at the right edge. A narrow "card" also gets a line for the outlet alone. */
  form?: 'line' | 'apart' | 'card'
  className?: string
}) {
  const outlets = new Set(article.others.map(({ feedId }) => feedId))
  outlets.delete(article.feedId)
  const at =
    time && whole(time === 'clock' ? clock(article.publishedAt) : shortTime(article.publishedAt))
  const ai = article.ai.title ? t('AI title') : article.ai.excerpt ? t('AI summary') : ''
  const length = minutes && article.minutes ? whole(t('{n} min', { n: article.minutes })) : ''
  // On a picture, marks in other colors would be hard to read.
  const color = (name: string) => (className === 'text-muted' ? name : '')
  const isCard = form === 'card'
  const source = isCard ? at : [outlet, at].filter(Boolean).join(', ')
  const look = cx('text-xs leading-snug', className)
  const parts: Part[] = [
    alert && { text: t('Alert'), look: cx('font-strong', color('text-alert')) },
    source && { text: source },
    form === 'line' && length && { text: length },
    outlets.size > 0 && { text: whole(plural(outlets.size + 1, '{n} outlet', '{n} outlets')) },
    ai && { text: whole(ai), look: color('text-ai') },
    article.bookmarked && { text: t('Bookmarked'), look: color('text-accent') },
    article.note && { text: t('Note') },
  ]
  if (form === 'line') return <Parts parts={parts} className={look} />
  return (
    <view className="flex flex-col gap-0.5">
      {isCard && outlet ? (
        <text className={look} text-maxline="1">
          {outlet}
        </text>
      ) : null}
      <view className="flex flex-row items-end gap-3">
        <view className="min-w-0 flex-1">
          <Parts parts={parts} className={look} />
        </view>
        {length ? <text className={cx(look, 'flex-shrink-0')}>{length}</text> : null}
      </view>
    </view>
  )
}

interface RowProps {
  article: ArticleRow
  outlet: string | undefined
  show: Settings['list']
  fresh?: boolean
  alert?: boolean
  /** There is a heading with the day above. */
  underDay?: boolean
  onOpen: (article: ArticleRow) => void
  onMenu: (article: ArticleRow) => void
  onRead: (article: ArticleRow) => void
  onBookmark: (article: ArticleRow) => void
}

export const Row = memo(function Row({
  article,
  outlet,
  show,
  fresh,
  alert,
  underDay,
  onOpen,
  onMenu,
  onRead,
  onBookmark,
}: RowProps) {
  const title = article.title || article.excerpt || t('Untitled')
  const { read, bookmarked } = article
  return (
    <Swipe
      right={{
        icon: read ? Mail : MailOpen,
        label: read ? t('Unread') : t('Read'),
        run: () => onRead(article),
      }}
      left={{
        icon: bookmarked ? BookmarkX : Bookmark,
        label: bookmarked ? t('Remove') : t('Bookmark'),
        run: () => onBookmark(article),
      }}
    >
      <Tap
        role="link"
        onTap={() => onOpen(article)}
        onHold={() => onMenu(article)}
        className="flex flex-row gap-4 py-3.5 pr-5 pl-5"
      >
        {fresh && !read ? (
          <view
            className="absolute bg-accent"
            style={{ left: '0px', top: '1.05rem', width: '4px', height: '1.1rem' }}
          />
        ) : null}
        <view className="flex min-w-0 flex-1 flex-col">
          {show.title || !show.summary ? (
            <text
              className={cx(
                'text-base leading-tight',
                read ? 'text-muted' : 'font-strong text-ink',
              )}
              text-maxline="3"
            >
              {title}
            </text>
          ) : null}
          {show.summary && article.excerpt ? (
            <text
              className={cx(
                'mt-1 text-sm leading-snug',
                show.title || read ? 'text-muted' : 'text-ink',
              )}
              text-maxline={String(show.lines)}
            >
              {article.excerpt}
            </text>
          ) : null}
          <view className="mt-1.5">
            <Meta
              article={article}
              outlet={outlet}
              alert={alert}
              time={show.date && (underDay ? 'clock' : true)}
              minutes={show.minutes}
              form="apart"
            />
          </view>
        </view>
        {show.image && article.imageUrl ? (
          <Photo
            of={article.id}
            src={article.imageUrl}
            className="mt-0.5 rounded-ui"
            style={{ width: '5.6rem', height: '4.3rem', flexShrink: 0 }}
          />
        ) : null}
      </Tap>
    </Swipe>
  )
})

interface Side {
  icon: typeof Bookmark
  label: string
  run: () => void
}

const far = 76

/** Moves with the finger. Far enough to the side, letting go does what the sign behind the row says. */
function Swipe({ left, right, children }: { left: Side; right: Side; children: ReactNode }) {
  const start = useMainThreadRef(0)
  const by = useMainThreadRef(0)
  const row = useMainThreadRef<MainThread.Element>(null)
  const under = useMainThreadRef<MainThread.Element>(null)
  const { run: runLeft } = left
  const { run: runRight } = right

  function onStart(event: MainThread.TouchEvent) {
    'main thread'
    start.current = event.detail.x
    by.current = 0
  }
  function onMove(event: MainThread.TouchEvent) {
    'main thread'
    const moved = event.detail.x - start.current
    if (by.current === 0 && Math.abs(moved) < 14) return
    if (by.current === 0) under.current?.setStyleProperties({ opacity: '1' })
    // Beyond the point that counts, the row follows more slowly.
    const free = Math.max(-far, Math.min(far, moved))
    by.current = moved
    row.current?.setStyleProperties({
      transition: 'none',
      transform: `translateX(${free + (moved - free) * 0.25}px)`,
    })
  }
  function onEnd() {
    'main thread'
    const moved = by.current
    if (moved === 0) return
    by.current = 0
    row.current?.setStyleProperties({
      transition: 'transform 180ms ease-out',
      transform: 'translateX(0px)',
    })
    if (moved > far) runOnBackground(runRight)()
    else if (moved < -far) runOnBackground(runLeft)()
  }

  return (
    <view className="relative overflow-hidden border-line border-b">
      <view
        main-thread:ref={under}
        className="absolute inset-0 flex flex-row items-center justify-between bg-raised px-5"
        style={{ opacity: 0 }}
        accessibility-elements-hidden={true}
      >
        <Sign {...right} />
        <Sign {...left} />
      </view>
      <view
        main-thread:ref={row}
        className="bg-panel"
        consume-slide-event={[
          [-40, 40],
          [140, 180],
          [-180, -140],
        ]}
        main-thread:bindtouchstart={onStart}
        main-thread:bindtouchmove={onMove}
        main-thread:bindtouchend={onEnd}
        main-thread:bindtouchcancel={onEnd}
      >
        {children}
      </view>
    </view>
  )
}

const Sign = ({ icon, label }: Side) => (
  <view className="flex flex-col items-center gap-1">
    <Icon icon={icon} color="accent" />
    <text className="font-strong text-accent text-xs">{label}</text>
  </view>
)
