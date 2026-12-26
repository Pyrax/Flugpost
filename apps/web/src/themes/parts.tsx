import { compareQuestion, openChat } from '@flugpost/app/chat'
import { guessLanguage, langOf, wordsBelow } from '@flugpost/app/content'
import { useData } from '@flugpost/app/data'
import type { HomeModel, PlacedSection } from '@flugpost/app/home'
import { dayName, language, plural, since, t } from '@flugpost/app/language'
import { plainRow } from '@flugpost/app/settings'
import { canListen, listenToMarkdown } from '@flugpost/app/speech'
import { teaserName } from '@flugpost/app/summaries'
import type { ArticleRow } from '@flugpost/core'
import { ArrowUp, ScrollText, Volume2 } from 'lucide-react'
import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AiText } from '../app/late.tsx'
import { smooth } from '../app/platform.ts'
import { cameBack, navigate, pathOf } from '../app/router.ts'
import { Meta, Row } from '../reading/Row.tsx'
import { SwipeHint } from '../reading/Swipes.tsx'
import { cx, Photo, Problem } from '../ui/index.tsx'
import { FoldersHere } from './FoldersHere.tsx'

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
      lang={langOf(article, 'title')}
    >
      {isWindow ? (
        <span className="window-frame">
          <Photo src={article.imageUrl} className="deep" />
        </span>
      ) : (
        photo && <Photo src={article.imageUrl} />
      )}
      <span className="story-text">
        <span className="story-title" dir="auto">
          {article.title || article.excerpt || t('Untitled')}
        </span>
        {article.read && (
          <span className="sr-only" lang={language}>
            {t('Already read')}
          </span>
        )}
        {excerpt && wordsBelow(article) && (
          <span className="story-excerpt" dir="auto" lang={langOf(article, 'excerpt')}>
            {wordsBelow(article)}
          </span>
        )}
        <Meta
          article={article}
          {...home.namesOf(article)}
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

/**
 * A new visit and newer articles begin with the top story again, wherever someone was before. Whoever comes back from an
 * article goes on where they were.
 */
export function useBeginning({ latest }: HomeModel, begin: () => void) {
  const newest = latest[0]?.id
  const before = useRef(newest)
  // biome-ignore lint/correctness/useExhaustiveDependencies: what to do is another function each time
  useLayoutEffect(() => {
    if (!cameBack() || before.current !== newest) begin()
    before.current = newest
  }, [newest])
}

/** An AI may take a while to write something. Then it makes its room softly instead of pushing the page down. */
function useSoftRoom<Element extends HTMLElement>(isHere: boolean) {
  const box = useRef<Element>(null)
  const wasHere = useRef(isHere)
  useLayoutEffect(() => {
    if (wasHere.current === isHere) return
    wasHere.current = isHere
    if (!isHere || smooth() === 'instant') return
    const height = `${box.current?.offsetHeight}px`
    box.current?.animate(
      { height: ['0px', height], opacity: [0, 0, 1], overflow: ['clip', 'clip'] },
      { duration: 480, easing: 'cubic-bezier(0.3, 0, 0.1, 1)' },
    )
  }, [isHere])
  return box
}

/** What happened since the last visit, in a few lines. */
export function Briefing({ home: { briefing } }: { home: HomeModel }) {
  const content = briefing?.content
  // It makes room for all of itself, so what shows its text has to be here first.
  const [isReady, setReady] = useState(AiText.isHere)
  useEffect(() => {
    const load = async () => {
      await AiText.prepare()
      setReady(true)
    }
    if (content) load().catch(() => {})
  }, [content])
  const box = useSoftRoom<HTMLElement>(Boolean(content && isReady))
  if (!content || !isReady) return null
  return (
    <section ref={box} className="briefing" aria-label={t('Briefing')}>
      <AiText text={briefing.content} sources={briefing.sources} small />
      <p className="briefing-by flex gap-3">
        {briefing.model && <span>{t('Written by AI')}</span>}
        {canListen() && (
          <button
            type="button"
            className="reach inline-flex items-center gap-1.5 hover:underline"
            data-listen
            title={`${t('Read aloud')} (l)`}
            onClick={() => listenToMarkdown({ view: 'home' }, t('Briefing'), briefing.content)}
          >
            <Volume2 className="size-4" /> {t('Read aloud')}
          </button>
        )}
      </p>
    </section>
  )
}

/** The newest summary. A tap opens all of it. It looks like something to open, and not like the text of the briefing. */
export function SummaryTeaser({
  home: { teaser },
  panel,
}: {
  home: HomeModel
  /** The class of the panel that a theme puts around it. */
  panel?: string
}) {
  const box = useSoftRoom<HTMLAnchorElement>(teaser !== null)
  if (!teaser) return null
  const { id, title, text, read } = teaser
  const link = (
    <a
      ref={box}
      href={pathOf({ view: 'summaries', id })}
      className="teaser"
      data-read={read}
      lang={guessLanguage(text)}
    >
      <span className="teaser-kind" lang={language}>
        <ScrollText aria-hidden="true" /> {teaserName(teaser)}
      </span>
      <span className="story-title" dir="auto">
        {title}
      </span>
      {read && (
        <span className="sr-only" lang={language}>
          {t('Already read')}
        </span>
      )}
      <span className="teaser-text" dir="auto">
        {text}
      </span>
    </a>
  )
  return panel ? <div className={panel}>{link}</div> : link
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
  // biome-ignore lint/correctness/useExhaustiveDependencies: whoever is at the end again already gets the next ones too
  useEffect(() => {
    if (!hasMore || !end.current) return
    const observer = new IntersectionObserver(
      (entries) => entries.at(-1)?.isIntersecting && more.current(),
      {
        rootMargin: '900px',
      },
    )
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [hasMore, articles.length])
  if (articles.length === 0) return null
  let day = dayName(Date.now())
  // The new ones stand first.
  const count = articles.findIndex((it) => !home.isNew(it))
  return (
    <section className="latest">
      <div className="latest-title">
        <h2 className="head">{t('Latest')}</h2>
        <FoldersHere />
      </div>
      <SwipeHint />
      {articles.map((article, index) => {
        const name = dayName(article.publishedAt)
        const heading = name !== day
        day = name
        return (
          <Fragment key={article.id}>
            {index > 0 && index === count && <NewUntilHere count={count} from={home.since} />}
            {heading && <h2 className="day">{name}</h2>}
            <Row
              article={article}
              list={homeList}
              {...home.namesOf(article)}
              show={settings?.list ?? homeRow}
              fresh={home.isNew(article)}
              alert={home.isAlert(article)}
              underDay
            />
          </Fragment>
        )
      })}
      {home.problem && <Problem error={home.problem} retry={loadMore} />}
      <div ref={end} />
    </section>
  )
}

/** Stands in the list below everything that came since the last visit, and counts what is above it. */
const NewUntilHere = ({ count, from = 0 }: { count: number; from?: number }) => (
  <p className="new-until-here">
    <ArrowUp aria-hidden="true" />
    {t('{n} new', { n: count })} {since(from)}
  </p>
)

/** The folders that someone gave a place on the front page, each with its first unread stories. */
export function Sections({
  home,
  sections,
  panel,
}: {
  home: HomeModel
  sections: PlacedSection[]
  /** The class of the panel that a theme puts around each of them. */
  panel?: string
}) {
  if (sections.length === 0) return null
  return (
    <div className="sections">
      {sections.map(({ id, name, unread, articles, isAbove }) => {
        const path = pathOf({ view: 'folder', id })
        return (
          <section key={id} data-folder={id} className={cx('section', panel)} aria-label={name}>
            <div className="section-head">
              <h2 className="head section-title">
                <a href={path}>{name}</a>
              </h2>
              {articles.length > 0 || (unread > 0 && !isAbove) ? (
                <a href={path} className="section-more">
                  {/* What came in the meantime does not push the page away under someone who reads it. */}
                  {articles.length > 0 ? t('Show all') : plural(unread, '{n} unread', '{n} unread')}
                </a>
              ) : (
                <span className="section-more">{t(isAbove ? 'See above' : 'All read')}</span>
              )}
            </div>
            {articles.length > 0 && (
              <div className="section-stories">
                {articles.map((article) => (
                  <Story key={article.id} article={article} home={home} look="brief" />
                ))}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}

/** The briefing and the newest summary. They stay in sight beside the list, and never leave the room beside it. */
export const Side = ({
  home: { briefing, teaser },
  children,
}: {
  home: HomeModel
  children: ReactNode
}) => (
  <div className="hold-side" hidden={briefing === null && !teaser}>
    <div className="hold-stays">{children}</div>
  </div>
)

/** What comes after the first screen: the folders, and below them the briefing and the list. */
export const Hold = ({
  home,
  sections,
  articles,
}: {
  home: HomeModel
  sections: PlacedSection[]
  articles: ArticleRow[]
}) => (
  <div className="hold">
    <Sections home={home} sections={sections} />
    <Side home={home}>
      <Briefing home={home} />
      <SummaryTeaser home={home} />
    </Side>
    <Latest home={home} articles={articles} />
  </div>
)
