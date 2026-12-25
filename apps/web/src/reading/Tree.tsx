import { useData } from '@flugpost/app/data'
import { closedFolders, editedFolder, foldOrOpen } from '@flugpost/app/folders'
import { t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import type { Feed, Output } from '@flugpost/core'
import { ChevronRight, CircleAlert } from 'lucide-react'
import { useAlertCount } from '../app/alerts.ts'
import { find, lose, useLost } from '../app/lost.ts'
import { pathOf, type Route } from '../app/router.ts'
import { Count, cx } from '../ui/index.tsx'

/** Whether the feeds show beside a list. */
export const treeOpen = store(true, 'tree')
const hidesRead = store(false, 'hides-read-feeds')

/** The icon of a website, or its first letter. */
export function FeedIcon({
  feed,
  className,
}: {
  feed: Pick<Feed, 'title' | 'iconUrl'>
  className?: string
}) {
  const { iconUrl } = feed
  const isLost = useLost(iconUrl)
  return iconUrl && !isLost ? (
    <img
      src={iconUrl}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onLoad={() => find(iconUrl)}
      onError={() => lose(iconUrl)}
      className={cx('size-4 flex-none rounded-[3px] object-contain', className)}
    />
  ) : (
    <span
      aria-hidden
      className={cx(
        'grid size-4 flex-none place-items-center rounded-[3px] bg-current/15 font-semibold text-[0.6rem]',
        className,
      )}
    >
      <span className="text-current">{[...feed.title.trim()][0]?.toUpperCase()}</span>
    </span>
  )
}

/** The arrow in front of a folder. It points down when the feeds of the folder show below. */
export const FoldArrow = ({ isOpen, className }: { isOpen: boolean; className?: string }) => (
  <ChevronRight
    aria-hidden
    className={cx('flex-none opacity-70 md:transition-transform', isOpen && 'rotate-90', className)}
  />
)

/** Every feed in the order of the list below: folder by folder, then the ones without. */
export const feedsInOrder = ({ folders, feeds }: Output<'feeds.list'>): Feed[] => [
  ...folders.flatMap(({ id }) => feeds.filter(({ folderId }) => folderId === id)),
  ...feeds.filter(({ folderId }) => !folderId),
]

export function Tree({ route }: { route: Route }) {
  const { data } = useData('feeds.list')
  const alerts = useAlertCount()
  const closed = closedFolders.use()
  const isShort = hidesRead.use()
  if (!data) return null
  const current = (view: Route['view'], id?: string) =>
    route.view === view && route.id === id ? 'page' : undefined
  const shown = (feeds: Feed[]) =>
    isShort ? feeds.filter(({ id, unread }) => unread > 0 || current('feed', id)) : feeds

  const link = (feed: Feed, inside = false) => (
    <a
      key={feed.id}
      href={pathOf({ view: 'feed', id: feed.id })}
      aria-current={current('feed', feed.id)}
      className={cx('tree-row', inside && 'ps-8')}
      title={feed.error ?? undefined}
    >
      <FeedIcon feed={feed} />
      <span className="min-w-0 truncate">{feed.title}</span>
      {feed.error && (
        <CircleAlert role="img" aria-label={feed.error} className="size-3.5 flex-none text-alert" />
      )}
      <Count value={feed.unread} />
    </a>
  )

  return (
    <nav aria-label={t('Feeds')} className="flex flex-col gap-px">
      <a href={pathOf({ view: 'unread' })} aria-current={current('unread')} className="tree-row">
        {t('Unread')}
        <Count value={data.unread} />
      </a>
      <a href={pathOf({ view: 'all' })} aria-current={current('all')} className="tree-row">
        {t('All articles')}
      </a>
      <a href={pathOf({ view: 'alerts' })} aria-current={current('alerts')} className="tree-row">
        {t('Alerts')}
        <Count value={alerts} />
      </a>
      {data.feeds.length > 0 && (
        <button
          type="button"
          className="tree-row mt-3 !text-sm"
          onClick={() => hidesRead.set(!isShort)}
        >
          {t(isShort ? 'Show all feeds' : 'Hide feeds without news')}
        </button>
      )}
      {data.feeds.length > 0 && (
        <button type="button" className="tree-row !text-sm" onClick={() => editedFolder.set({})}>
          {t('New folder')}
        </button>
      )}
      {data.folders.map((folder) => {
        const feeds = data.feeds.filter(({ folderId }) => folderId === folder.id)
        const isOpen = !closed.includes(folder.id)
        const broken = feeds.filter(({ error }) => error).length
        if (isShort && shown(feeds).length === 0 && !current('folder', folder.id)) return null
        return (
          <div key={folder.id} data-folder={folder.id}>
            <div className="relative">
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={t(isOpen ? 'Close {name}' : 'Open {name}', { name: folder.name })}
                className="absolute inset-y-0 start-0 z-1 grid w-8 place-items-center"
                onClick={() => foldOrOpen(folder.id)}
              >
                <FoldArrow isOpen={isOpen} className="size-3.5" />
              </button>
              <a
                href={pathOf({ view: 'folder', id: folder.id })}
                aria-current={current('folder', folder.id)}
                className="tree-row ps-8 font-semibold"
              >
                <span className="min-w-0 truncate">{folder.name}</span>
                {!isOpen && broken > 0 && (
                  <CircleAlert
                    role="img"
                    aria-label={t('{n} with a problem', { n: broken })}
                    className="size-3.5 flex-none text-alert"
                  />
                )}
                <Count value={folder.unread} />
              </a>
            </div>
            {isOpen && shown(feeds).map((feed) => link(feed, true))}
          </div>
        )
      })}
      {data.folders.length > 0 && <div className="h-2" />}
      <div data-folder="">
        {shown(data.feeds.filter(({ folderId }) => !folderId)).map((feed) => link(feed))}
      </div>
    </nav>
  )
}
