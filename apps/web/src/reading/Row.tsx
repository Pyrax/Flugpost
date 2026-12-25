import { langOf, wordsBelow } from '@flugpost/app/content'
import { type Names, outletCount } from '@flugpost/app/home'
import { clock, language, plural, shortTime, t } from '@flugpost/app/language'
import type { ArticleRow, Settings } from '@flugpost/core'
import { Bookmark, NotebookPen } from 'lucide-react'
import { memo } from 'react'
import { pathOf, type Route } from '../app/router.ts'
import { cx, Photo } from '../ui/index.tsx'

/** How many outlets report on it, when it is more than one. */
function outletsOf(article: ArticleRow): string | undefined {
  const count = outletCount(article)
  return count > 1 ? plural(count, '{n} outlet', '{n} outlets') : undefined
}

/**
 * Outlet, time and everything special about an article. It stays one line, so nothing below it moves when a bookmark or
 * the time to read comes later. A long name of an outlet is cut, and what does not fit after it is not seen.
 */
export function Meta({
  article,
  outlet,
  feed,
  alert,
  time = true,
  minutes,
}: Names & {
  article: ArticleRow
  alert?: boolean
  /** Under the heading of a day, the clock is enough. */
  time?: boolean | 'clock'
  minutes?: boolean
}) {
  const outlets = outletsOf(article)
  return (
    <div className="meta one-line" lang={language}>
      <span>
        {alert && <span className="alert">{t('Alert')}</span>}
        {outlet && (
          <span className="truncate" dir="auto">
            {outlet}
            {time && ', '}
          </span>
        )}
        {time && (
          <time dateTime={new Date(article.publishedAt).toISOString()}>
            {time === 'clock' ? clock(article.publishedAt) : shortTime(article.publishedAt)}
          </time>
        )}
        {article.bookmarked && (
          <Bookmark
            role="img"
            aria-label={t('Bookmarked')}
            className="size-3 flex-none self-center fill-current"
          />
        )}
        {article.note && !article.noteLine && (
          <NotebookPen
            role="img"
            aria-label={t('Has a note')}
            className="size-3 flex-none self-center"
          />
        )}
      </span>
      {article.editedSinceRead && <span className="edited">{t('Edited')}</span>}
      {article.ai.title && <span className="ai">{t('AI title')}</span>}
      {!article.ai.title && article.ai.excerpt && <span className="ai">{t('AI summary')}</span>}
      {outlets && <span>{outlets}</span>}
      {feed && (
        <span className="feed">
          <span dir="auto">{feed}</span>
        </span>
      )}
      {minutes && article.minutes && (
        <span className="minutes">{t('{n} min', { n: article.minutes })}</span>
      )}
    </div>
  )
}

export const Row = memo(function Row({
  article,
  list,
  outlet,
  feed,
  show,
  open,
  fresh,
  alert,
  underDay,
}: Names & {
  article: ArticleRow
  /** The list this row belongs to. The article opens on top of it. */
  list: Route
  show: Settings['list']
  open?: boolean
  fresh?: boolean
  alert?: boolean
  /** There is a heading with the day above. */
  underDay?: boolean
}) {
  const title = article.title || article.excerpt || t('Untitled')
  const words = show.title ? wordsBelow(article) : article.excerpt
  const note = article.noteLine
  // Rows far below are not drawn, and a screen reader would find links without a name there.
  const name = [
    fresh && !article.read && t('New'),
    title,
    alert && t('Alert'),
    outlet,
    feed,
    shortTime(article.publishedAt),
    article.editedSinceRead && t('Edited'),
    article.ai.title ? t('AI title') : article.ai.excerpt && t('AI summary'),
    outletsOf(article),
    article.bookmarked && t('Bookmarked'),
    note ? t('Your note: {text}', { text: note }) : article.note && t('Has a note'),
    article.read && t('Already read'),
  ]
  return (
    <a
      href={pathOf({ ...list, article: article.id })}
      aria-label={name.filter(Boolean).join(', ')}
      className="row"
      data-id={article.id}
      data-read={article.read}
      aria-current={open || undefined}
      // A screen reader reads the whole link with one voice, and most of it is the title.
      lang={langOf(article, 'title')}
    >
      {fresh && !article.read && (
        <span className="fresh">
          <span className="sr-only">{t('New')}</span>
        </span>
      )}
      <span className="min-w-0">
        {(show.title || !show.summary || note) && (
          <span className="row-title" dir="auto">
            {title}
          </span>
        )}
        {note && (
          // Nobody knows its language. It is why this row is here, so it also stands in rows without a teaser.
          <span
            lang=""
            dir="auto"
            className="row-excerpt row-note"
            style={{ '--lines': show.summary ? show.lines : 1 } as React.CSSProperties}
          >
            <NotebookPen className="me-1.5 inline size-3.5 align-[-0.125em]" />
            {note}
          </span>
        )}
        {!note && show.summary && words && (
          <span
            lang={langOf(article, 'excerpt')}
            dir="auto"
            className={cx('row-excerpt', !show.title && 'text-ink')}
            style={{ '--lines': show.lines } as React.CSSProperties}
          >
            {words}
          </span>
        )}
        <Meta
          article={article}
          outlet={outlet}
          feed={feed}
          alert={alert}
          time={show.date && (underDay ? 'clock' : true)}
          minutes={show.minutes}
        />
      </span>
      {show.image && <Photo src={article.imageUrl} />}
    </a>
  )
})
