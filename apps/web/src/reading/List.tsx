import { queries, useArticles, useData, useMarks } from '@flugpost/app/data'
import { dayName, number, plural, t } from '@flugpost/app/language'
import { inputOf, onlyUnread, useNewer } from '@flugpost/app/lists'
import { plainRow } from '@flugpost/app/settings'
import { shown } from '@flugpost/app/shown'
import type { ArticleRow } from '@flugpost/core'
import { Fragment, Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { StoppedFeed } from '../app/parts.tsx'
import { platform } from '../app/platform.ts'
import { cameBack, forgetListPlace, isIncoming, isToReturn, type Route } from '../app/router.ts'
import { rowsInSight } from '../app/scroll.ts'
import { say } from '../app/wait.ts'
import { Pointed } from '../mouse/late.tsx'
import { Loading, Problem, Spinner } from '../ui/index.tsx'
import { ListHead } from './ListHead.tsx'
import { NothingHere } from './Nothing.tsx'
import { PullToRefresh } from './Pulls.tsx'
import { Row } from './Row.tsx'
import { SwipeHint, Swipes } from './Swipes.tsx'
import { Newer } from './trouble.tsx'

export function ArticleList({ route, title }: { route: Route; title: string }) {
  const unread = onlyUnread.use()
  const input = inputOf(route, unread)
  const here = useMemo(() => ({ view: route.view, id: route.id }), [route.view, route.id])
  const { data: settings } = useData('settings.get')
  const { data: feeds } = useData('feeds.list')
  const { data: home } = useData('home.get')
  const { data: notices } = useData('notices.list')
  // Without words there is nothing to look for yet.
  const isIdle = route.view === 'search' && !route.id
  const list = useArticles(input, !isIdle, cameBack)
  const marks = useMarks()
  const scroller = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)

  const articles = useMemo(
    () => (isIdle ? [] : (list.data?.pages.flatMap((page) => page.articles) ?? [])),
    [list.data, isIdle],
  )
  const outlets = useMemo(() => new Map(feeds?.feeds.map((feed) => [feed.id, feed.title])), [feeds])
  const alerts = useMemo(
    () =>
      new Set(notices?.filter(({ kind }) => kind === 'alert').map(({ articleId }) => articleId)),
    [notices],
  )
  const newer = useNewer(input, articles[0], settings?.order !== 'oldest')

  useEffect(() => {
    shown.set({
      list: here,
      ids: articles.map(({ id }) => id),
      // Bookmarks stand in the order in which they were saved.
      times: here.view === 'bookmarks' ? undefined : articles.map(({ publishedAt }) => publishedAt),
    })
  }, [articles, here])

  // biome-ignore lint/correctness/useExhaustiveDependencies: another list starts at its top
  useEffect(() => {
    if (cameBack()) return
    scroller.current?.scrollTo(0, 0)
    // After loading the page again, new articles may stand above the old place, and nobody has seen those yet.
    if (settings?.readOnScroll !== false) forgetListPlace()
  }, [route.view, route.id])

  useFarRows(scroller, route, articles.length)
  useReturnToRow(scroller, route.article)

  const { hasNextPage, fetchNextPage } = list
  const isFound =
    Boolean(route.view === 'search' && route.id && list.data) && !list.isPlaceholderData
  // The cursor is still in the field, so whoever does not see the rows hears what came.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the answer to other words
  useEffect(() => {
    if (!isFound) return
    const { length } = articles
    if (length === 0) say(t('Nothing found'))
    else if (hasNextPage) say(t('More than {n} articles', { n: number(length) }))
    else say(plural(length, '{n} article', '{n} articles'))
  }, [isFound, route.id])
  // biome-ignore lint/correctness/useExhaustiveDependencies: whoever is at the end again already gets the next ones too
  useEffect(() => {
    if (!hasNextPage || !end.current) return
    const observer = new IntersectionObserver(
      // A busy phone hands over several at once, and only the last one says where the end is now.
      (entries) => entries.at(-1)?.isIntersecting && void fetchNextPage(),
      { root: scroller.current, rootMargin: '900px' },
    )
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [hasNextPage, fetchNextPage, articles.length])

  // On a phone, the open article hides the list, whose end so never comes into sight. "Next article" goes on anyway.
  // Each of the last articles asks again, for when the connection was gone.
  const nearEnd = articles.slice(-5).find(({ id }) => id === route.article)?.id
  useEffect(() => {
    if (hasNextPage && nearEnd) void fetchNextPage()
  }, [hasNextPage, nearEnd, fetchNextPage])

  useReadOnScroll(
    scroller,
    articles,
    settings?.readOnScroll ?? false,
    (passed) => void marks.readStories(passed),
  )

  const showDays = Boolean(settings) && isIncoming(route.view)
  return (
    <section className="pane list" aria-label={title}>
      <ListHead route={route} title={title} isEmpty={articles.length === 0} />
      <div ref={scroller} className="pane-scroll relative">
        <Swipes />
        <Pointed />
        <div className="sticky top-2 z-2 grid h-0 justify-items-center">
          <PullToRefresh
            box={() => scroller.current}
            feed={route.view === 'feed' ? route.id : undefined}
          />
          <Newer
            count={newer}
            onShow={() => {
              scroller.current?.scrollTo({ top: 0 })
              // Without "exact", the empty input of all articles would mean every other list too, Home among them.
              void queries.resetQueries({ queryKey: ['articles.list', input], exact: true })
              void queries.resetQueries({ queryKey: ['head', input], exact: true })
            }}
          />
        </div>
        {list.isPending && !isIdle ? (
          <Loading />
        ) : list.isError && !list.isFetchNextPageError ? (
          <Problem error={list.error} retry={() => void list.refetch()} />
        ) : (
          articles.length === 0 && <NothingHere route={route} />
        )}
        {route.view === 'feed' && articles.length > 0 && (
          <Suspense>
            <StoppedFeed id={route.id ?? ''} />
          </Suspense>
        )}
        {portionsOf(articles, showDays).map(({ key, day, isFirst, rows }) => (
          <Fragment key={key}>
            {day && isFirst && <h2 className="day">{day}</h2>}
            <div className="rows" style={{ '--count': rows.length } as React.CSSProperties}>
              {rows.map((article) => (
                <Fragment key={article.id}>
                  <Row
                    article={article}
                    list={here}
                    outlet={
                      route.view === 'feed'
                        ? undefined
                        : (outlets.get(article.feedId) ?? article.feedTitle)
                    }
                    show={settings?.list ?? plainRow}
                    open={article.id === route.article}
                    fresh={Boolean(home?.since && article.fetchedAt > home.since)}
                    alert={alerts.has(article.id)}
                    underDay={showDays}
                  />
                  {article === (articles[1] ?? articles[0]) && <SwipeHint />}
                </Fragment>
              ))}
            </div>
          </Fragment>
        ))}
        {list.isFetchingNextPage && (
          <div className="grid place-items-center p-5 text-muted">
            <Spinner />
          </div>
        )}
        {/* Here and not at the top, where nobody would see why the list goes no further. */}
        {list.isFetchNextPageError && (
          <Problem error={list.error} retry={() => void fetchNextPage()} />
        )}
        <div ref={end} />
      </div>
    </section>
  )
}

interface Portion {
  /**
   * The date, and how many of the same date stand above it. So the rows stay where they are when Today becomes Yesterday,
   * and one more article at the top moves only the last row of each portion on into the next one.
   */
  key: string
  /** Empty in a list without days. */
  day: string
  /** The name of the day stands above it. */
  isFirst: boolean
  rows: ArticleRow[]
}

/**
 * The rows of a list go together in portions. While someone scrolls, the browser looks at each portion whether it has to
 * be drawn. When it looked at each row, it came too late in a long list, and a fast swipe led to empty space.
 */
function portionsOf(articles: ArticleRow[], showDays: boolean): Portion[] {
  const portions: Portion[] = []
  // An article may get another date while the list is open. It stays in its place, and then a day comes twice.
  const counts = new Map<string, number>()
  for (const article of articles) {
    const day = showDays ? dayName(article.publishedAt) : ''
    const last = portions.at(-1)
    const isSameDay = last?.day === day
    if (isSameDay && last.rows.length < 25) {
      last.rows.push(article)
      continue
    }
    const date = showDays ? new Date(article.publishedAt).toDateString() : ''
    const above = counts.get(date) ?? 0
    counts.set(date, above + 1)
    portions.push({ key: `${date} ${above}`, day, isFirst: !isSameDay, rows: [article] })
  }
  return portions
}

/**
 * WebKit goes through all rows with each step of the wheel, so after a thousand of them the list of the Linux app
 * stuttered. It passes over what is hidden. In a browser, its own search still finds every row.
 */
function useFarRows(
  scroller: React.RefObject<HTMLDivElement | null>,
  { view, id }: Route,
  count: number,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: another list or a longer one has other portions
  useLayoutEffect(() => {
    if (platform().kind !== 'desktop') return
    const portions = scroller.current?.querySelectorAll('.rows') ?? []
    const observer = new IntersectionObserver(
      (entries) => {
        // In a narrow window, the open article hides the whole list, and that comes back as it was.
        if (!scroller.current?.checkVisibility()) return
        // The row with the focus would lose it, and the next key would mean another article.
        for (const { target, isIntersecting } of entries)
          target.toggleAttribute(
            'data-far',
            !isIntersecting && !target.contains(document.activeElement),
          )
      },
      // Far enough for whoever drags the scroll bar.
      { root: scroller.current, rootMargin: '8000px' },
    )
    for (const portion of portions) observer.observe(portion)
    return () => {
      observer.disconnect()
      for (const portion of portions) portion.removeAttribute('data-far')
    }
  }, [view, id, count, scroller])
}

/** Closing an article leads back to its row, for the eyes and for the keyboard. */
function useReturnToRow(
  scroller: React.RefObject<HTMLDivElement | null>,
  article: string | undefined,
) {
  const before = useRef(article)
  useEffect(() => {
    const last = before.current
    before.current = article
    const row =
      last && !article
        ? scroller.current?.querySelector<HTMLElement>(`.row[data-id="${CSS.escape(last)}"]`)
        : undefined
    // What is hidden cannot take the focus.
    row?.closest('.rows')?.removeAttribute('data-far')
    row?.focus({ preventScroll: true })
    if (!isToReturn('list')) row?.scrollIntoView({ block: 'nearest' })
  }, [article, scroller])
}

/** Marks rows as read once they have left the top of the list. */
function useReadOnScroll(
  scroller: React.RefObject<HTMLDivElement | null>,
  articles: ArticleRow[],
  enabled: boolean,
  read: (passed: ArticleRow[]) => void,
) {
  const latest = useRef({ articles, read })
  latest.current = { articles, read }
  useEffect(() => {
    const box = scroller.current
    if (!enabled || !box) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = () => {
      timer = undefined
      const top = box.getBoundingClientRect().top
      const unread = new Map(
        latest.current.articles.filter(({ read }) => !read).map((row) => [row.id, row]),
      )
      const rows = [...box.querySelectorAll<HTMLElement>('.row')]
      const next = rowsInSight(box).find((row) => row.getBoundingClientRect().bottom >= top)
      const passed = rows
        .slice(0, next ? rows.indexOf(next) : 0)
        .flatMap((row) => unread.get(row.dataset.id ?? '') ?? [])
      if (passed.length > 0) latest.current.read(passed)
    }
    const onScroll = () => {
      timer ??= setTimeout(check, 600)
    }
    box.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      box.removeEventListener('scroll', onScroll)
      clearTimeout(timer)
    }
  }, [enabled, scroller])
}
