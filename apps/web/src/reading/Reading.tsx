import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { shown } from '@flugpost/app/shown'
import { toast } from '@flugpost/app/toast'
import { Suspense, useEffect, useLayoutEffect, useRef } from 'react'
import { treeOver } from '../app/beside.ts'
import { Reader, TreePane } from '../app/late.tsx'
import { FeedsPage } from '../app/parts.tsx'
import { isTouch } from '../app/platform.ts'
import { cameBack, forgetPage, leavePage, type Route, readRoute } from '../app/router.ts'
import { usePageTitle } from '../app/title.ts'
import { Loading } from '../ui/index.tsx'
import { ArticleList } from './List.tsx'
import { ListEdge } from './ListEdge.tsx'
import type { Hero } from './open.tsx'
import { TreeToggle, useTree } from './TreeToggle.tsx'

/**
 * The feeds, a list and the open article, side by side where there is room for them. Discover and the statistics take the
 * place of the last two.
 */
export function Reading({ route, hero }: { route: Route; hero: Hero }) {
  const { data, isStale } = useData('feeds.list')
  const tree = useTree()
  const isPage = route.view === 'feeds'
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
  useEffect(() => {
    // Once they had a place of their own, they do not come back above the list by themselves.
    if (tree.hasRoom || tree.isSingle) treeOver.set(false)
  }, [tree.hasRoom, tree.isSingle])
  // The back button can lead to a feed or folder that was removed in the meantime. Another device can also remove the
  // folder that is open here, whose list would stay without a tab.
  const isUnknown = (route.view === 'feed' && !feed) || (route.view === 'folder' && !folder)
  const isOver = cameBack() || (route.view === 'folder' && !isStale)
  const isGone = data !== undefined && isUnknown && !route.article && isOver
  useEffect(() => {
    // The name at the top would lead back here again and again.
    if (data && !isStale && isUnknown && route.id) forgetPage(route.id)
  }, [data, isStale, isUnknown, route.id])
  const last = useRef(folder)
  if (folder) last.current = folder
  useLayoutEffect(() => {
    // Whoever has just deleted it here is on the way to the lists already.
    if (!isGone || !route.id || readRoute().id !== route.id) return
    const before = last.current?.id === route.id ? last.current?.name : undefined
    // Behind an old address, the page says that it is gone.
    if (!before && !cameBack()) return
    // A device that has just joined may bring a folder of the same name, and only one of the two is left.
    const twin = data?.folders.find(({ name }) => name.toLowerCase() === before?.toLowerCase())
    if (before && !twin) toast(t('The folder {name} is gone', { name: before }))
    leavePage(route.id, twin && { view: 'folder', id: twin.id })
  }, [isGone, route.id, data])
  return (
    <div
      className="reading"
      data-tree={tree.isOpen && tree.hasRoom}
      data-page={isPage}
      data-open={isPage || Boolean(route.article)}
    >
      {tree.isOpen && (
        <Suspense fallback={tree.hasRoom && <aside className="pane tree" />}>
          <TreePane route={route} isOver={!tree.hasRoom} />
        </Suspense>
      )}
      {route.view === 'feeds' ? (
        <section className="pane article">
          <header className="pane-head">
            <TreeToggle />
            <h1 className="head min-w-0 flex-1 truncate text-lg">
              {t(route.id === 'statistics' ? 'Statistics' : 'Discover')}
            </h1>
          </header>
          <Suspense fallback={<Loading />}>
            <FeedsPage id={route.id} />
          </Suspense>
        </section>
      ) : (
        <ListAndArticle route={route} title={titles[route.view] ?? ''} hero={hero} />
      )}
    </div>
  )
}

function ListAndArticle({ route, title, hero }: { route: Route; title: string; hero: Hero }) {
  const { view, id, article } = route
  return (
    <>
      <ArticleList
        key={view === 'search' ? 'search' : `${view} ${id}`}
        route={route}
        title={title}
      />
      <ListEdge />
      {article ? (
        // On a slow connection, its code may come later than the first tap. The list stays there meanwhile.
        <Suspense
          fallback={
            <div className="pane article">
              <Loading />
            </div>
          }
        >
          <Reader id={article} list={{ view, id }} hero={hero} />
        </Suspense>
      ) : (
        <div className="pane article reader-blank">
          <Hint route={route} />
        </div>
      )}
    </>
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
