import {
  type ListInput,
  patchArticles,
  queries,
  useArticles,
  useClient,
  useData,
  useMarks,
  useRun,
} from '@flugpost/app/data'
import { dayName, plural, t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { toast } from '@flugpost/app/toast'
import type { ArticleRow, Settings } from '@flugpost/core'
import { useQuery } from '@tanstack/react-query'
import { ArrowUp, CheckCheck, PanelLeft, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { Fragment, type ReactNode, useEffect, useMemo, useRef } from 'react'
import type { Route } from '../app/router.ts'
import { IconButton, Loading, Menu, Problem, Spinner } from '../ui/index.tsx'
import { Row } from './Row.tsx'
import { shown } from './shown.ts'

export const treeOpen = store(true, 'tree')
export const refreshing = store(false)

export function inputOf({ view, id }: Route): ListInput {
  switch (view) {
    case 'unread':
    case 'bookmarks':
    case 'alerts':
      return { view }
    case 'feed':
      return { feedId: id }
    case 'folder':
      return { folderId: id }
    case 'search':
      return { query: id }
    default:
      return {}
  }
}

export function useRefresh() {
  const run = useRun()
  return async (id?: string) => {
    if (refreshing.get()) return
    refreshing.set(true)
    const result = await run('feeds.refresh', { id })
    refreshing.set(false)
    if (!result) return
    await queries.invalidateQueries({ queryKey: ['articles.list'] })
    toast(
      result.added > 0
        ? plural(result.added, '{n} new article', '{n} new articles')
        : t('Nothing new'),
    )
  }
}

export function useMarkAll() {
  const run = useRun()
  const marks = useMarks()
  return async (input: ListInput) => {
    const { view: _, limit: __, cursor: ___, since: ____, ...scope } = input
    const result = await run('articles.markAllRead', scope)
    if (!result) return
    const { ids } = result
    if (ids.length === 0) return toast(t('Everything was read already'))
    patchArticles(ids, { read: true })
    toast(plural(ids.length, '{n} marked as read', '{n} marked as read'), {
      undo: () => void marks.read(ids, false),
    })
  }
}

/** Which parts of an article a list shows, and in which order. */
export function LayoutMenu() {
  const run = useRun()
  const { data: settings } = useData('settings.get')
  if (!settings) return null
  const { list } = settings
  const set = (patch: Partial<Settings['list']>) => void run('settings.update', { list: patch })
  return (
    <Menu
      label={t('Layout of the list')}
      trigger={<SlidersHorizontal className="size-[1.15rem]" />}
      items={[
        { heading: t('Show') },
        {
          label: t('Title'),
          checked: list.title,
          disabled: list.title && !list.summary,
          run: () => set({ title: !list.title }),
        },
        {
          label: t('Summary'),
          checked: list.summary,
          disabled: list.summary && !list.title,
          run: () => set({ summary: !list.summary }),
        },
        { label: t('Time'), checked: list.date, run: () => set({ date: !list.date }) },
        { label: t('Photo'), checked: list.image, run: () => set({ image: !list.image }) },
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
          run: () => void run('settings.update', { mergeStories: !settings.mergeStories }),
        },
      ]}
    />
  )
}

/** Tells whether something newer than the list has arrived, without moving the list under the reader. */
function useNewer(input: ListInput, top: ArticleRow | undefined, newest: boolean) {
  const client = useClient()
  const { data } = useQuery({
    queryKey: ['head', input],
    queryFn: () => client.call('articles.list', { ...input, limit: 20 }),
    enabled: Boolean(top) && newest && !input.query,
    staleTime: Number.POSITIVE_INFINITY,
  })
  if (!data || !top) return 0
  return data.articles.filter(
    ({ fetchedAt, publishedAt }) => fetchedAt > top.fetchedAt && publishedAt > top.publishedAt,
  ).length
}

export function ArticleList({
  route,
  title,
  heading,
  empty,
}: {
  route: Route
  title: string
  /** Takes the place of the title, for the search field. */
  heading?: ReactNode
  empty: ReactNode
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: an opened article does not change the list
  const input = useMemo(() => inputOf(route), [route.view, route.id])
  const { data: settings } = useData('settings.get')
  const { data: feeds } = useData('feeds.list')
  const { data: home } = useData('home.get')
  const { data: notices } = useData('notices.list')
  const list = useArticles(input)
  const refresh = useRefresh()
  const markAll = useMarkAll()
  const marks = useMarks()
  const busy = refreshing.use()
  const tree = treeOpen.use()
  const scroller = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)

  const articles = useMemo(
    () => list.data?.pages.flatMap((page) => page.articles) ?? [],
    [list.data],
  )
  const outlets = useMemo(() => new Map(feeds?.feeds.map((feed) => [feed.id, feed.title])), [feeds])
  const alerts = useMemo(
    () =>
      new Set(notices?.filter(({ kind }) => kind === 'alert').map(({ articleId }) => articleId)),
    [notices],
  )
  const newer = useNewer(input, articles[0], settings?.order !== 'oldest')

  useEffect(() => {
    shown.set({ list: { view: route.view, id: route.id }, ids: articles.map(({ id }) => id) })
  }, [articles, route.view, route.id])

  // biome-ignore lint/correctness/useExhaustiveDependencies: another list starts at its top
  useEffect(() => {
    scroller.current?.scrollTo(0, 0)
  }, [route.view, route.id])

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
    (ids) => void marks.read(ids),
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
        {heading ?? <h1 className="head min-w-0 flex-1 truncate text-lg">{title}</h1>}
        <IconButton
          label={t('Check for new articles')}
          shortcut="r"
          disabled={busy}
          onClick={() => void refresh(route.view === 'feed' ? route.id : undefined)}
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
        <LayoutMenu />
      </header>
      <div ref={scroller} className="pane-scroll relative">
        {newer > 0 && (
          <div className="sticky top-2 z-2 grid h-0 justify-items-center">
            <button
              type="button"
              className="button button-solid button-small h-8 shadow-lg"
              onClick={() => {
                scroller.current?.scrollTo({ top: 0 })
                void queries.resetQueries({ queryKey: ['articles.list', input] })
                void queries.resetQueries({ queryKey: ['head', input] })
              }}
            >
              <ArrowUp className="size-4" />
              {plural(newer, '{n} new article', '{n} new articles')}
            </button>
          </div>
        )}
        {list.isPending ? (
          <Loading />
        ) : list.isError ? (
          <Problem error={list.error} retry={() => void list.refetch()} />
        ) : articles.length === 0 ? (
          empty
        ) : (
          articles.map((article) => {
            const name = showDays ? dayName(article.publishedAt) : ''
            const heading = name !== day
            day = name
            return (
              <Fragment key={article.id}>
                {heading && <h2 className="day">{name}</h2>}
                <Row
                  article={article}
                  list={{ view: route.view, id: route.id }}
                  outlet={route.view === 'feed' ? undefined : outlets.get(article.feedId)}
                  show={
                    settings?.list ?? {
                      title: true,
                      summary: true,
                      date: true,
                      image: false,
                      lines: 2,
                    }
                  }
                  open={article.id === route.article}
                  fresh={Boolean(home?.since && article.fetchedAt > home.since)}
                  alert={alerts.has(article.id)}
                />
              </Fragment>
            )
          })
        )}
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

/** Marks rows as read once they have left the top of the list. */
function useReadOnScroll(
  scroller: React.RefObject<HTMLDivElement | null>,
  articles: ArticleRow[],
  enabled: boolean,
  read: (ids: string[]) => void,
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
      const unread = new Set(
        latest.current.articles.filter(({ read }) => !read).map(({ id }) => id),
      )
      const passed = [...box.querySelectorAll<HTMLElement>('.row')]
        .filter((row) => row.getBoundingClientRect().bottom < top)
        .map((row) => row.dataset.id ?? '')
        .filter((id) => unread.has(id))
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
