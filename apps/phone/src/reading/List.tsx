import { queries, useArticles, useData, useMarks, useRun } from '@flugpost/app/data'
import { dayName, plural, t } from '@flugpost/app/language'
import {
  inputOf,
  onlyUnread,
  searchExamples,
  useMarkAll,
  useNewer,
  useRefresh,
  useSearchHint,
} from '@flugpost/app/lists'
import { shown } from '@flugpost/app/shown'
import type { ArticleRow, Settings } from '@flugpost/core'
import { ArrowUp, CheckCheck, SlidersHorizontal } from 'lucide'
import { type ReactNode, useEffect, useMemo, useRef } from 'react'
import { navigate, type Route } from '../router.ts'
import { Header } from '../ui/header.tsx'
import {
  Below,
  Button,
  cx,
  Empty,
  IconButton,
  Loading,
  Problem,
  Segments,
  Spinner,
} from '../ui/index.tsx'
import { Refreshable } from '../ui/refresh.tsx'
import { Entries, type Item, openSheet } from '../ui/sheet.tsx'
import { Row } from './Row.tsx'
import { openFeeds, useTrouble } from './trouble.tsx'
import { useRows } from './useRows.ts'

/** Which parts of an article a list shows, and in which order. */
const openLayout = (canFilter: boolean) =>
  openSheet({ title: t('Layout of the list'), body: <LayoutSheet canFilter={canFilter} /> })

function LayoutSheet({ canFilter }: { canFilter: boolean }) {
  const run = useRun()
  const unread = onlyUnread.use()
  const { data: settings } = useData('settings.get')
  if (!settings) return null
  const { list, order, mergeStories } = settings
  const show = (patch: Partial<Settings['list']>) => void run('settings.update', { list: patch })
  const items: Item[] = [
    ...(canFilter
      ? [
          {
            label: t('Only unread'),
            checked: unread,
            run: () => onlyUnread.set(!unread),
          },
          'line' as const,
        ]
      : []),
    {
      label: t('Title'),
      checked: list.title,
      run: () => (list.summary || !list.title) && show({ title: !list.title }),
    },
    {
      label: t('Summary'),
      checked: list.summary,
      run: () => (list.title || !list.summary) && show({ summary: !list.summary }),
    },
    { label: t('Time'), checked: list.date, run: () => show({ date: !list.date }) },
    {
      label: t('Reading time'),
      checked: list.minutes,
      run: () => show({ minutes: !list.minutes }),
    },
    { label: t('Photo'), checked: list.image, run: () => show({ image: !list.image }) },
    'line',
    ...(['newest', 'oldest'] as const).map((entry) => ({
      label: entry === 'newest' ? t('Newest first') : t('Oldest first'),
      checked: order === entry,
      run: () => void run('settings.update', { order: entry }),
    })),
    'line',
    {
      label: t('Group the same story'),
      checked: mergeStories,
      run: () => void run('settings.update', { mergeStories: !mergeStories }),
    },
  ]
  return <Entries items={items} />
}

type Line = { key: string; day?: string; article?: ArticleRow }

/** The rows of a list with a heading above each day. */
export function linesOf(articles: ArticleRow[], days: boolean): Line[] {
  let day = ''
  return articles.flatMap((article): Line[] => {
    const name = days ? dayName(article.publishedAt) : ''
    const line = { key: article.id, article }
    if (name === day) return [line]
    day = name
    return [{ key: `day ${name}`, day: name }, line]
  })
}

export const Day = ({ name }: { name: string }) => (
  <view className="border-line border-b bg-panel px-5 pt-5 pb-2">
    <text className="font-strong text-muted text-sm" accessibility-traits="header">
      {name}
    </text>
  </view>
)

/** What has arrived since the list was loaded is only offered, so that nothing moves under the reader. */
export const Newer = ({
  count,
  onTap,
  className = 'top-3',
}: {
  count: number
  onTap: () => void
  className?: string
}) =>
  count > 0 ? (
    <view className={cx('absolute right-0 left-0 flex flex-row justify-center', className)}>
      <Button look="solid" small icon={ArrowUp} onTap={onTap}>
        {plural(count, '{n} new article', '{n} new articles')}
      </Button>
    </view>
  ) : null

export const toTop = (listId: string) =>
  lynx
    .createSelectorQuery()
    .select(`#${listId}`)
    .invoke({ method: 'scrollToPosition', params: { index: 0 } })
    .exec()

const titles: Partial<Record<Route['view'], () => string>> = {
  unread: () => t('Unread'),
  all: () => t('All articles'),
  alerts: () => t('Alerts'),
  bookmarks: () => t('Bookmarks'),
}

export function ArticleList({ route, search }: { route: Route; search?: ReactNode }) {
  const { view, id } = route
  const unread = onlyUnread.use()
  const input = useMemo(() => inputOf({ view, id }, unread), [view, id, unread])
  const { data: feeds } = useData('feeds.list')
  const { data: home } = useData('home.get')
  const { settings, show, outlets, alerts, handlers } = useRows({ view, id })
  const isIdle = view === 'search' && !id
  const list = useArticles(input, !isIdle)
  const refresh = useRefresh(openFeeds)
  const markAll = useMarkAll()
  const marks = useMarks()
  const listId = useRef(`list-${Math.random().toString(36).slice(2, 9)}`)

  const articles = useMemo(
    () => list.data?.pages.flatMap((page) => page.articles) ?? [],
    [list.data],
  )
  const newer = useNewer(input, articles[0], settings?.order !== 'oldest')
  const lines = useMemo(
    () => linesOf(articles, view !== 'bookmarks' && view !== 'search'),
    [articles, view],
  )
  useEffect(() => {
    shown.set({
      list: { view, id },
      ids: articles.map((article) => article.id),
      times: articles.map((article) => article.publishedAt),
    })
  }, [articles, view, id])

  const passed = useReadOnScroll(
    lines,
    settings?.readOnScroll ?? false,
    (passed) => void marks.readStories(passed),
  )
  const title =
    view === 'feed'
      ? feeds?.feeds.find((feed) => feed.id === id)?.title
      : view === 'folder'
        ? feeds?.folders.find((folder) => folder.id === id)?.name
        : titles[view]?.()
  const isInbox = view === 'unread' || view === 'all' || view === 'alerts'

  return (
    <view className="flex h-full flex-col bg-panel">
      <Header title={search ? undefined : title} middle={search}>
        {view !== 'bookmarks' && view !== 'search' ? (
          <IconButton
            icon={CheckCheck}
            color="onScene"
            label={t('Mark all as read')}
            onTap={() => void markAll(input)}
          />
        ) : null}
        <IconButton
          icon={SlidersHorizontal}
          color="onScene"
          label={t('Layout of the list')}
          onTap={() => openLayout(view === 'feed' || view === 'folder')}
        />
      </Header>
      {isInbox ? (
        <view className="border-line border-b px-5 py-2.5">
          <Segments
            value={view}
            options={[
              ['unread', t('Unread')],
              ['all', t('All')],
              ['alerts', t('Alerts')],
            ]}
            onChange={(next) => navigate({ view: next })}
          />
        </view>
      ) : null}
      {view === 'bookmarks' ? (
        <view className="border-line border-b px-5 py-2.5">
          <Segments
            value={id ?? 'all'}
            options={[
              ['all', t('Bookmarks')],
              ['notes', t('With a note')],
            ]}
            onChange={(next) => navigate({ view, id: next === 'all' ? undefined : next })}
          />
        </view>
      ) : null}
      <view className="relative min-h-0 flex-1">
        <Refreshable
          enabled={view !== 'bookmarks' && view !== 'search'}
          onRefresh={() => refresh(view === 'feed' ? id : undefined)}
        >
          {/* A list stays where it is when rows come in, which would be below all of them here. So the rows get a new one. */}
          <list
            key={articles.length > 0 ? `articles ${view} ${id}` : 'state'}
            id={listId.current}
            className="h-full w-full"
            list-type="single"
            span-count={1}
            scroll-orientation="vertical"
            lower-threshold-item-count={12}
            preload-buffer-count={4}
            scroll-event-throttle={400}
            bindscrolltolower={() => {
              if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage()
            }}
            bindscroll={passed}
          >
            {isIdle || list.isPending || list.isError || articles.length === 0 ? (
              <list-item key="state" item-key="state" full-span={true}>
                {isIdle ? (
                  <SearchHelp />
                ) : list.isPending ? (
                  <Loading />
                ) : list.isError ? (
                  <Problem error={list.error} retry={() => void list.refetch()} />
                ) : (
                  <NothingHere route={{ view, id }} />
                )}
              </list-item>
            ) : null}
            {lines.map(({ key, day, article }) => (
              <list-item
                key={key}
                item-key={key}
                full-span={true}
                recyclable={true}
                estimated-main-axis-size-px={article ? 116 : 44}
              >
                {article ? (
                  <Row
                    article={article}
                    outlet={view === 'feed' ? undefined : outlets.get(article.feedId)}
                    show={show}
                    fresh={Boolean(home?.since && article.fetchedAt > home.since)}
                    alert={alerts.has(article.id)}
                    underDay={view !== 'bookmarks' && view !== 'search'}
                    {...handlers}
                  />
                ) : (
                  <Day name={day ?? ''} />
                )}
              </list-item>
            ))}
            <list-item key="end" item-key="end" full-span={true}>
              <view className="flex flex-col items-center pt-5">
                {list.isFetchingNextPage ? <Spinner /> : null}
                <Below />
              </view>
            </list-item>
          </list>
        </Refreshable>
        <Newer
          count={newer}
          onTap={() => {
            toTop(listId.current)
            void queries.resetQueries({ queryKey: ['articles.list', input] })
            void queries.resetQueries({ queryKey: ['head', input] })
          }}
        />
      </view>
    </view>
  )
}

const SearchHelp = () => (
  <view className="flex flex-col gap-3.5 px-5 pt-7">
    <text className="font-head text-ink text-xl leading-head">
      {t('Search titles, texts and outlets')}
    </text>
    {searchExamples.map(([example, meaning]) => (
      <view key={example} className="flex flex-col gap-0.5">
        <text className="font-strong text-base text-ink">{example}</text>
        <text className="text-muted text-sm leading-snug">{t(meaning)}</text>
      </view>
    ))}
  </view>
)

function NothingHere({ route }: { route: Route }) {
  const { view } = route
  const unread = onlyUnread.use()
  const trouble = useTrouble(route)
  const hint = useSearchHint(view === 'search' ? route.id : undefined)
  const { data } = useData('feeds.list')
  const isEveryOne = Boolean(data?.feeds.length && data.feeds.every(({ error }) => error))
  if (trouble && (view === 'all' || view === 'feed' || (view === 'unread' && isEveryOne)))
    return trouble
  if (data?.feeds.length === 0 && view === 'unread')
    return (
      <Empty
        title={t('No feeds yet')}
        text={t('Follow a few websites, and their new articles appear here.')}
      >
        <Button look="solid" onTap={() => navigate({ view: 'feeds', id: 'discover' })}>
          {t('Discover feeds')}
        </Button>
      </Empty>
    )
  if (unread && (view === 'feed' || view === 'folder'))
    return (
      <Empty title={t('All read')}>
        <Button onTap={() => onlyUnread.set(false)}>{t('Show read articles too')}</Button>
      </Empty>
    )
  switch (view) {
    case 'unread':
      return (
        <Empty title={t('All read')} text={t('New articles appear here as they arrive.')}>
          <Button onTap={() => navigate({ view: 'all' })}>{t('Show all articles')}</Button>
        </Empty>
      )
    case 'bookmarks':
      if (route.id === 'notes')
        return (
          <Empty
            title={t('No notes yet')}
            text={t('Write one from the menu of an article. It is saved with it as Markdown.')}
          />
        )
      return (
        <Empty
          title={t('No bookmarks yet')}
          text={t(
            'Swipe an article to the left, or tap the bookmark while you read. Bookmarks stay, even when their feed is gone.',
          )}
        />
      )
    case 'alerts':
      return (
        <Empty
          title={t('No alerts')}
          text={t(
            'Name the words that matter to you, and Flugpost tells you at once when they come up.',
          )}
        >
          <Button onTap={() => navigate({ view: 'settings', id: 'notifications' })}>
            {t('Set up an alert')}
          </Button>
        </Empty>
      )
    case 'search':
      return <Empty title={t('Nothing found')} text={hint ?? t('Try fewer or shorter words.')} />
    default:
      return <Empty title={t('No articles yet')} text={t('This feed has not sent any.')} />
  }
}

interface Scrolled {
  detail: { attachedCells?: { index: number }[] }
}

/** Marks rows as read once they have left the top of the list. */
function useReadOnScroll(lines: Line[], enabled: boolean, read: (passed: ArticleRow[]) => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = useRef({ lines, read })
  latest.current = { lines, read }
  useEffect(() => () => clearTimeout(timer.current), [])
  if (!enabled) return undefined
  return ({ detail: { attachedCells = [] } }: Scrolled) => {
    const first = Math.min(...attachedCells.map(({ index }) => index))
    if (!Number.isFinite(first) || first < 1) return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const { lines, read } = latest.current
      const passed = lines
        .slice(0, first)
        .flatMap(({ article }) => (article && !article.read ? [article] : []))
      if (passed.length > 0) read(passed)
    }, 600)
  }
}
