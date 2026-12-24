import { compareQuestion, openChat } from '@flugpost/app/chat'
import { langOf } from '@flugpost/app/content'
import { useData } from '@flugpost/app/data'
import type { HomeModel } from '@flugpost/app/home'
import { dayName, plural, t } from '@flugpost/app/language'
import { plainRow } from '@flugpost/app/settings'
import { canListen, listenToMarkdown } from '@flugpost/app/speech'
import type { ArticleRow } from '@flugpost/core'
import { Volume2 } from 'lucide-react'
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { navigate, pathOf } from '../app/router.ts'
import { AiText } from '../reading/Content.tsx'
import { Meta, Row } from '../reading/Row.tsx'
import { SwipeHint } from '../reading/Swipes.tsx'
import { cx, Photo } from '../ui/index.tsx'

export const storyPath = (article: ArticleRow) => pathOf({ view: 'home', article: article.id })

/** One story on the front page. The look decides about size and place, the content is the same everywhere. */
export function Story({
  article,
  home,
  look,
  photo = true,
  window: isWindow,
  excerpt,
  time,
}: {
  article: ArticleRow
  home: HomeModel
  look: string
  photo?: boolean
  /** The photo stays behind a little while the page scrolls, like the world behind a window. */
  window?: boolean
  excerpt?: boolean
  time?: boolean
}) {
  const { data: settings } = useData('settings.get')
  return (
    <a
      href={storyPath(article)}
      className={cx('story', `story-${look}`)}
      data-id={article.id}
      data-read={article.read}
      data-alert={home.isAlert(article) || undefined}
    >
      {isWindow ? (
        <span className="window-frame">
          <Photo src={article.imageUrl} className="deep" />
        </span>
      ) : (
        photo && <Photo src={article.imageUrl} />
      )}
      <span className="story-text">
        <span className="story-title" dir="auto" lang={langOf(article, 'title')}>
          {article.title || article.excerpt || t('Untitled')}
        </span>
        {excerpt && article.excerpt && (
          <span className="story-excerpt" dir="auto" lang={langOf(article, 'excerpt')}>
            {article.excerpt}
          </span>
        )}
        <Meta
          article={article}
          outlet={home.outletOf(article)}
          alert={home.isAlert(article)}
          time={time}
          minutes={settings?.list.minutes ?? plainRow.minutes}
        />
      </span>
    </a>
  )
}

/** Opens a story that several outlets report on, with the assistant beside it when there is one. */
export function useCompare() {
  const { data: ai } = useData('ai.state')
  return (article: ArticleRow) => {
    navigate({ view: 'home', article: article.id })
    if (ai?.ready.chat) openChat({ articleId: article.id, send: compareQuestion() })
  }
}

/** What happened since the last visit, in a few lines. Without AI it is a list of the biggest stories. */
export function Briefing({ home: { briefing } }: { home: HomeModel }) {
  const box = useRef<HTMLElement>(null)
  const isHere = Boolean(briefing?.content)
  const wasHere = useRef(isHere)
  // An AI may take a while to write it. Then it makes its room softly instead of pushing the page down.
  useLayoutEffect(() => {
    if (!isHere || wasHere.current) return
    wasHere.current = true
    const height = `${box.current?.offsetHeight}px`
    box.current?.animate(
      { height: ['0px', height], opacity: [0, 0, 1], overflow: ['clip', 'clip'] },
      { duration: 480, easing: 'cubic-bezier(0.3, 0, 0.1, 1)' },
    )
  }, [isHere])
  if (!briefing?.content) return null
  return (
    <section ref={box} className="briefing" aria-label={t('Briefing')}>
      <AiText text={briefing.content} sources={briefing.sources} small />
      <p className="briefing-by flex gap-3">
        {briefing.model && <span>{t('Written by AI')}</span>}
        {canListen() && (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 hover:underline"
            onClick={() => listenToMarkdown('briefing', t('Briefing'), briefing.content)}
          >
            <Volume2 className="size-4" /> {t('Read aloud')}
          </button>
        )}
      </p>
    </section>
  )
}

/** The numbers of the day, one short line. */
export function Counts({ home: { counts, news } }: { home: HomeModel }) {
  if (!counts) return null
  return (
    <p className="counts">
      {news.since && (
        <a href={pathOf({ view: 'unread' })}>{t('{n} unread', { n: counts.unread })}</a>
      )}
      {counts.readToday > 0 && <span>{t('{n} read today', { n: counts.readToday })}</span>}
      <a href={pathOf({ view: 'feeds', id: 'statistics' })}>
        {plural(counts.feedsToday, '{n} active feed', '{n} active feeds')}
      </a>
    </p>
  )
}

const homeList = { view: 'home' } as const
const homeRow = { ...plainRow, image: true }

/** Everything else, newest first. More arrives while someone scrolls. */
export function Latest({ home, articles }: { home: HomeModel; articles: ArticleRow[] }) {
  const { data: settings } = useData('settings.get')
  const end = useRef<HTMLDivElement>(null)
  const { hasMore, loadMore } = home
  const more = useRef(loadMore)
  more.current = loadMore
  useEffect(() => {
    if (!hasMore || !end.current) return
    const observer = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && more.current(),
      {
        rootMargin: '900px',
      },
    )
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [hasMore])
  if (articles.length === 0) return null
  let day = dayName(Date.now())
  return (
    <section className="latest">
      <h2 className="head latest-title">{t('Latest')}</h2>
      <SwipeHint />
      {articles.map((article) => {
        const name = dayName(article.publishedAt)
        const heading = name !== day
        day = name
        return (
          <Fragment key={article.id}>
            {heading && <h2 className="day">{name}</h2>}
            <Row
              article={article}
              list={homeList}
              outlet={home.outletOf(article)}
              show={settings?.list ?? homeRow}
              fresh={home.isFresh(article)}
              alert={home.isAlert(article)}
              underDay
            />
          </Fragment>
        )
      })}
      <div ref={end} />
    </section>
  )
}

/** What comes after the first screen. The children stand above the briefing. */
export const Hold = ({
  home,
  articles,
  children,
}: {
  home: HomeModel
  articles: ArticleRow[]
  children?: ReactNode
}) => (
  <div className="hold">
    <div className="hold-side">
      {children}
      <Briefing home={home} />
      <Counts home={home} />
    </div>
    <Latest home={home} articles={articles} />
  </div>
)
