import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { shown } from '@flugpost/app/shown'
import { toast } from '@flugpost/app/toast'
import { Suspense, useLayoutEffect, useRef } from 'react'
import { isAsking } from '../app/asking.ts'
import { Reader } from '../app/late.tsx'
import { isTouch } from '../app/platform.ts'
import { cameBack, navigate, type Route, readRoute } from '../app/router.ts'
import { usePageTitle } from '../app/title.ts'
import { PointedFeed } from '../mouse/late.tsx'
import { Loading } from '../ui/index.tsx'
import { ArticleList } from './List.tsx'
import { ListEdge } from './ListEdge.tsx'
import type { Hero } from './open.tsx'
import { Tree, treeOpen } from './Tree.tsx'

/** The feeds, a list and the open article, side by side where there is room for them. */
export function Reading({ route, hero }: { route: Route; hero: Hero }) {
  const { data, isStale } = useData('feeds.list')
  // The assistant needs the room of the feeds.
  const isAsked = isAsking.use()
  const tree = treeOpen.use() && !isAsked
  const feed = data?.feeds.find(({ id }) => id === route.id)
  const folder = data?.folders.find(({ id }) => id === route.id)
  const titles: Partial<Record<Route['view'], string>> = {
    unread: t('Unread'),
    all: t('All articles'),
    alerts: t('Alerts'),
    bookmarks: t('Bookmarks'),
    search: t('Search'),
    feed: feed?.title ?? t('Feed'),
    folder: folder?.name ?? t('Folder'),
  }
  usePageTitle(route.article ? undefined : titles[route.view])
  // The back button can lead to a feed or folder that was removed in the meantime. Another device can also remove the
  // folder that is open here, whose list would stay without a tab.
  const isUnknown = (route.view === 'feed' && !feed) || (route.view === 'folder' && !folder)
  const isOver = cameBack() || (route.view === 'folder' && !isStale)
  const isGone = data !== undefined && isUnknown && !route.article && isOver
  const last = useRef(folder)
  if (folder) last.current = folder
  useLayoutEffect(() => {
    // Whoever has just deleted it here is on the way to Home already.
    if (!isGone || readRoute().id !== route.id) return
    const before = last.current?.id === route.id ? last.current?.name : undefined
    // Behind an old address, the page says that it is gone.
    if (!before && !cameBack()) return
    // A device that has just joined may bring a folder of the same name, and only one of the two is left.
    const twin = data?.folders.find(({ name }) => name.toLowerCase() === before?.toLowerCase())
    if (before && !twin) toast(t('The folder {name} is gone', { name: before }))
    navigate(twin ? { view: 'folder', id: twin.id } : { view: 'home' }, { replace: true })
  }, [isGone, route.id, data])
  return (
    <div className="reading" data-tree={tree} data-open={Boolean(route.article)}>
      {tree && (
        <aside className="pane tree">
          <div className="pane-scroll relative px-3 pb-6">
            <PointedFeed />
            <Tree route={route} />
          </div>
        </aside>
      )}
      <ArticleList
        key={route.view === 'search' ? 'search' : `${route.view} ${route.id}`}
        route={route}
        title={titles[route.view] ?? ''}
      />
      <ListEdge />
      {route.article ? (
        // On a slow connection, its code may come later than the first tap. The list stays there meanwhile.
        <Suspense
          fallback={
            <div className="pane article">
              <Loading />
            </div>
          }
        >
          <Reader id={route.article} list={{ view: route.view, id: route.id }} hero={hero} />
        </Suspense>
      ) : (
        <div className="pane article reader-blank">
          <Hint route={route} />
        </div>
      )}
    </div>
  )
}

function Hint({ route }: { route: Route }) {
  const { list, ids } = shown.use()
  const isEmpty = list.view === route.view && list.id === route.id && ids.length === 0
  if (isTouch())
    return <p className="hint-keys">{!isEmpty && t('Tap an article to read it here')}</p>
  return (
    <p className="hint-keys">
      {!isEmpty && (
        <>
          <kbd className="kbd">j</kbd> {t('opens the first article')}{' '}
        </>
      )}
      <kbd className="kbd">?</kbd> {t('shows all keys')}
    </p>
  )
}
