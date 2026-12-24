import { queries, useArticles, useData, useMarks, useRun } from '@flugpost/app/data'
import { dayName, t } from '@flugpost/app/language'
import {
  inputOf,
  onlyUnread,
  refreshing,
  useMarkAll,
  useNewer,
  useRefresh,
} from '@flugpost/app/lists'
import { plainRow } from '@flugpost/app/settings'
import { store } from '@flugpost/app/store'
import type { ArticleRow, Settings } from '@flugpost/core'
import { CheckCheck, PanelLeft, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { Fragment, type ReactNode, useEffect, useMemo, useRef } from 'react'
import { cameBack, navigate, type Route } from '../app/router.ts'
import { IconButton, Loading, Problem, Segments, Spinner } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { Filters } from './Filters.tsx'
import { PullToRefresh } from './Pulls.tsx'
import { Row } from './Row.tsx'
import { SwipeHint, Swipes } from './Swipes.tsx'
import { shown } from './shown.ts'
import { Newer } from './trouble.tsx'

export const treeOpen = store(true, 'tree')
/** Which parts of an article a list shows, and in which order. */
export function LayoutMenu({
  canFilter,
  onRefresh,
}: {
  canFilter: boolean
  onRefresh: () => void
}) {
  const run = useRun()
  const unread = onlyUnread.use()
  const { data: settings } = useData('settings.get')
  if (!settings) return null
  const { list } = settings
  const set = (patch: Partial<Settings['list']>) => void run('settings.update', { list: patch })
  return (
    <Menu
      label={t('Layout of the list')}
      trigger={<SlidersHorizontal className="size-[1.15rem]" />}
      items={[
        canFilter && {
          label: t('Only unread'),
          checked: unread,
          run: () => onlyUnread.set(!unread),
        },
        // On a phone there is no button for it, only pulling the list down.
        matchMedia('(max-width: 820px)').matches && {
          label: t('Check for new articles'),
          run: onRefresh,
        },
        'line',
        { heading: t('Show') },
        {
          label: t('Title'),
          checked: list.title,
          stays: true,
          disabled: list.title && !list.summary,
          run: () => set({ title: !list.title }),
        },
        {
          label: t('Summary'),
          checked: list.summary,
          stays: true,
          disabled: list.summary && !list.title,
          run: () => set({ summary: !list.summary }),
        },
        { label: t('Time'), checked: list.date, stays: true, run: () => set({ date: !list.date }) },
        {
          label: t('Reading time'),
          checked: list.minutes,
          stays: true,
          run: () => set({ minutes: !list.minutes }),
        },
        {
          label: t('Photo'),
          checked: list.image,
          stays: true,
          run: () => set({ image: !list.image }),
        },
        'line',
        {
          label: t('Newest first'),
          checked: settings.order === 'newest',
          run: () => void run('settings.update', { order: 'newest' }),
        },
        {
          label: t('Oldest first'),
          checked: settings.order === 'oldest',
          run: () => void run('settings.update', { order: 'oldest' }),
        },
        'line',
        {
          label: t('Group the same story'),
          checked: settings.mergeStories,
          stays: true,
          run: () => void run('settings.update', { mergeStories: !settings.mergeStories }),
        },
      ]}
    />
  )
}

export function ArticleList({
  route,
  title,
  heading,
  tools,
  empty,
}: {
  route: Route
  title: string
  /** Takes the place of the title, for the search field. */
  heading?: ReactNode
  tools?: ReactNode
  empty: ReactNode
}) {
  const unread = onlyUnread.use()
  // biome-ignore lint/correctness/useExhaustiveDependencies: an opened article does not change the list
  const input = useMemo(() => inputOf(route, unread), [route.view, route.id, unread])
  const here = useMemo(() => ({ view: route.view, id: route.id }), [route.view, route.id])
  const { data: settings } = useData('settings.get')
  const { data: feeds } = useData('feeds.list')
  const { data: home } = useData('home.get')
  const { data: notices } = useData('notices.list')
  // Without words there is nothing to look for yet.
  const isIdle = route.view === 'search' && !route.id
  const list = useArticles(input, !isIdle, cameBack)
  const refresh = useRefresh(() => navigate({ view: 'feeds' }))
  const check = () => refresh(route.view === 'feed' ? route.id : undefined)
  const markAll = useMarkAll()
  const marks = useMarks()
  const busy = refreshing.use()
  const tree = treeOpen.use()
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
    if (!cameBack()) scroller.current?.scrollTo(0, 0)
  }, [route.view, route.id])

  useReturnToRow(scroller, route.article)

  const { hasNextPage, fetchNextPage } = list
  useEffect(() => {
    if (!hasNextPage || !end.current) return
    const observer = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && void fetchNextPage(),
      { root: scroller.current, rootMargin: '900px' },
    )
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [hasNextPage, fetchNextPage])

  useReadOnScroll(
    scroller,
    articles,
    settings?.readOnScroll ?? false,
    (passed) => void marks.readStories(passed),
  )

  const showDays = settings && route.view !== 'bookmarks' && route.view !== 'search'
  let day = ''
  return (
    <section className="pane list" aria-label={title}>
      <header className="pane-head">
        <IconButton
          label={t(tree ? 'Hide feeds' : 'Show feeds')}
          className="tree-toggle -ms-3"
          onClick={() => treeOpen.set(!tree)}
        >
          <PanelLeft className="size-[1.15rem]" />
        </IconButton>
        <h1 className={heading ? 'sr-only' : 'head min-w-0 flex-1 truncate text-lg'}>{title}</h1>
        {heading}
        {!heading && route.view !== 'bookmarks' && <Filters route={here} />}
        {busy && busy.total > 4 && (
          <span className="text-muted text-sm tabular-nums" role="status">
            {t('{done} of {total} feeds', busy)}
          </span>
        )}
        <IconButton
          label={t('Check for new articles')}
          shortcut="r"
          className="check"
          disabled={Boolean(busy)}
          onClick={() => void check()}
        >
          <RefreshCw className={`size-[1.1rem] ${busy ? 'animate-spin' : ''}`} />
        </IconButton>
        {route.view !== 'bookmarks' && (
          <IconButton
            label={t('Mark all as read')}
            shortcut="Shift+A"
            disabled={articles.length === 0}
            onClick={() => void markAll(input)}
          >
            <CheckCheck className="size-[1.15rem]" />
          </IconButton>
        )}
        <LayoutMenu
          canFilter={route.view === 'feed' || route.view === 'folder'}
          onRefresh={() => void check()}
        />
        {tools}
      </header>
      {route.view === 'bookmarks' && (
        <div className="flex-none px-4 pt-3 pb-1">
          <Segments
            label={title}
            value={route.id ?? 'all'}
            options={[
              ['all', t('Bookmarks')],
              ['notes', t('With a note')],
            ]}
            onChange={(next) =>
              navigate({ view: 'bookmarks', id: next === 'all' ? undefined : next })
            }
            className="segments-small"
          />
        </div>
      )}
      <div ref={scroller} className="pane-scroll relative">
        <Swipes />
        <div className="sticky top-2 z-2 grid h-0 justify-items-center">
          <PullToRefresh
            box={() => scroller.current}
            feed={route.view === 'feed' ? route.id : undefined}
          />
          <Newer
            count={newer}
            onShow={() => {
              scroller.current?.scrollTo({ top: 0 })
              void queries.resetQueries({ queryKey: ['articles.list', input] })
              void queries.resetQueries({ queryKey: ['head', input] })
            }}
          />
        </div>
        {list.isPending && !isIdle ? (
          <Loading />
        ) : list.isError ? (
          <Problem error={list.error} retry={() => void list.refetch()} />
        ) : (
          articles.length === 0 && empty
        )}
        {articles.map((article, index) => {
          const name = showDays ? dayName(article.publishedAt) : ''
          const heading = name !== day
          day = name
          return (
            <Fragment key={article.id}>
              {heading && <h2 className="day">{name}</h2>}
              <Row
                article={article}
                list={here}
                outlet={route.view === 'feed' ? undefined : outlets.get(article.feedId)}
                show={settings?.list ?? plainRow}
                open={article.id === route.article}
                fresh={Boolean(home?.since && article.fetchedAt > home.since)}
                alert={alerts.has(article.id)}
                underDay={showDays}
              />
              {index === Math.min(1, articles.length - 1) && <SwipeHint />}
            </Fragment>
          )
        })}
        {list.isFetchingNextPage && (
          <div className="grid place-items-center p-5 text-muted">
            <Spinner />
          </div>
        )}
        <div ref={end} />
      </div>
    </section>
  )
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
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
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
      const passed = [...box.querySelectorAll<HTMLElement>('.row')]
        .filter((row) => row.getBoundingClientRect().bottom < top)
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
