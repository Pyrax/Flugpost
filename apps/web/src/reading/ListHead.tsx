import { useData, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { inputOf, onlyUnread, refreshing, useMarkAll, useRefresh } from '@flugpost/app/lists'
import { choices, rowParts } from '@flugpost/app/settings'
import type { Input } from '@flugpost/core'
import { CheckCheck, PanelLeft, RefreshCw, Search, SlidersHorizontal } from 'lucide-react'
import { Suspense, useEffect, useRef, useState } from 'react'
import { FeedTools } from '../app/parts.tsx'
import { isNarrow } from '../app/platform.ts'
import { isIncoming, navigate, type Route, readRoute } from '../app/router.ts'
import { cx, IconButton, Segments } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { Filters } from './Filters.tsx'
import { treeOpen } from './Tree.tsx'
import { openFeeds } from './trouble.tsx'

/** What stands above a list: what it shows, and what one can do with all of it. */
export function ListHead({
  route,
  title,
  isEmpty,
}: {
  route: Route
  title: string
  isEmpty: boolean
}) {
  const { view, id } = route
  const feed = view === 'feed' ? id : undefined
  const tree = treeOpen.use()
  const busy = refreshing.use()
  const refresh = useRefresh(openFeeds)
  const markAll = useMarkAll()
  const check = () => void refresh(feed)
  return (
    <>
      <header className="pane-head">
        <IconButton
          label={t(tree ? 'Hide feeds' : 'Show feeds')}
          className="tree-toggle -ms-3"
          onClick={() => treeOpen.set(!tree)}
        >
          <PanelLeft className="size-[1.15rem]" />
        </IconButton>
        <h1 className={view === 'search' ? 'sr-only' : 'head min-w-0 flex-1 truncate text-lg'}>
          {title}
        </h1>
        {view === 'search' && <SearchBox route={route} />}
        {isIncoming(view) && <Filters route={route} />}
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
          onClick={check}
        >
          <RefreshCw className={cx('size-[1.1rem]', busy && 'animate-spin')} />
        </IconButton>
        {view !== 'bookmarks' && (
          <IconButton
            label={t('Mark all as read')}
            shortcut="Shift+A"
            disabled={isEmpty}
            onClick={() => void markAll(inputOf(route))}
          >
            <CheckCheck className="size-[1.15rem]" />
          </IconButton>
        )}
        <LayoutMenu canFilter={view === 'feed' || view === 'folder'} onRefresh={check} />
        {feed && (
          <Suspense>
            <FeedTools id={feed} />
          </Suspense>
        )}
      </header>
      {view === 'bookmarks' && (
        <div className="flex-none px-4 pt-3 pb-1">
          <Segments
            label={title}
            value={id ?? 'all'}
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
    </>
  )
}

/** Which parts of an article a list shows, and in which order. */
function LayoutMenu({ canFilter, onRefresh }: { canFilter: boolean; onRefresh: () => void }) {
  const run = useRun()
  const unread = onlyUnread.use()
  const { data: settings } = useData('settings.get')
  if (!settings) return null
  const { list, order, mergeStories } = settings
  const set = (patch: Input<'settings.update'>) => void run('settings.update', patch)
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
        isNarrow() && { label: t('Check for new articles'), run: onRefresh },
        'line',
        { heading: t('Show') },
        ...rowParts(list).map(({ part, label, fixed }) => ({
          label,
          checked: list[part],
          stays: true,
          disabled: fixed,
          run: () => set({ list: { [part]: !list[part] } }),
        })),
        'line',
        ...choices.order().map(([value, label]) => ({
          label,
          checked: value === order,
          run: () => set({ order: value }),
        })),
        'line',
        {
          label: t('Group the same story'),
          checked: mergeStories,
          stays: true,
          run: () => set({ mergeStories: !mergeStories }),
        },
      ]}
    />
  )
}

function SearchBox({ route }: { route: Route }) {
  const [text, setText] = useState(route.id ?? '')
  /** The words that this field knows from the address, or has put there itself. */
  const known = useRef(route.id)
  // biome-ignore lint/correctness/useExhaustiveDependencies: others come from a link or the back button
  useEffect(() => {
    const { view, id } = readRoute()
    if (view !== 'search' || id === known.current) return
    known.current = id
    setText(id ?? '')
  }, [route.id])
  useEffect(() => {
    const id = text.trim() || undefined
    if (id === known.current) return
    const timer = setTimeout(() => {
      known.current = id
      navigate({ view: 'search', id }, { replace: true })
    }, 250)
    return () => clearTimeout(timer)
  }, [text])
  return (
    <label className="relative min-w-0 flex-1">
      <Search
        aria-hidden
        className="absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted"
      />
      <input
        id="search"
        type="search"
        className="input !min-h-9 !ps-9"
        aria-label={t('Search all articles')}
        placeholder={t('Search all articles')}
        // biome-ignore lint/a11y/noAutofocus: the person opened the search to type
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            // The browser would empty the field.
            event.preventDefault()
            event.currentTarget.blur()
          }
          if (event.key === 'Enter' || event.key === 'ArrowDown') {
            event.preventDefault()
            event.currentTarget.blur()
            document.querySelector<HTMLElement>('.list .row')?.focus()
          }
        }}
      />
    </label>
  )
}
