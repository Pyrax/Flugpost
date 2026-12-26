import { useData } from '@flugpost/app/data'
import { lastArticle, sortByFolder } from '@flugpost/app/feeds'
import { closedFolders, foldOrOpen } from '@flugpost/app/folders'
import { t } from '@flugpost/app/language'
import type { Feed, Folder } from '@flugpost/core'
import { Archive, CircleAlert, Eye } from 'lucide-react'
import { type ReactNode, Suspense, useState } from 'react'
import { useAlertCount } from '../app/alerts.ts'
import { feedWindow, hidesRead } from '../app/beside.ts'
import { FeedsTools } from '../app/parts.tsx'
import { pathOf, type Route } from '../app/router.ts'
import { Count, cx, SearchField } from '../ui/index.tsx'
import { FeedIcon, FoldArrow } from './FeedIcon.tsx'

/** With fewer feeds than this, all of them are in sight, and nobody has to look for one. */
const many = 12

export function Tree({ route }: { route: Route }) {
  const { data } = useData('feeds.list')
  const alerts = useAlertCount()
  const closed = closedFolders.use()
  const isShort = hidesRead.use()
  const [filter, setFilter] = useState('')
  if (!data) return null
  const current = (view: Route['view'], id?: string) =>
    route.view === view && route.id === id ? 'page' : undefined
  const hasFilter = data.feeds.length > many
  const words = hasFilter ? filter.trim().toLowerCase() : ''
  const { matching, folders, rest } = sortByFolder(data, words)
  const aside = matching(data.aside)
  const shown = (feeds: Feed[]) =>
    isShort && !words ? feeds.filter(({ id, unread }) => unread > 0 || current('feed', id)) : feeds
  const broken = data.feeds.filter(({ error }) => error).length

  const link = (feed: Feed, inside = false) => (
    <a
      key={feed.id}
      href={pathOf({ view: 'feed', id: feed.id })}
      aria-current={current('feed', feed.id)}
      className={cx('tree-row', inside && 'ps-8')}
      title={feed.error ?? lastArticle(feed)}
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
      <div className="tree-head">
        <h2>{t('Your feeds')}</h2>
        <Suspense>
          <FeedsTools folders={data.folders} />
        </Suspense>
      </div>
      {hasFilter && (
        <SearchField
          className="mb-1 flex-none"
          label={t('Filter your feeds')}
          placeholder={t('Filter')}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      )}
      {broken > 0 && !words && (
        <button type="button" className="tree-row" onClick={() => feedWindow.set('broken')}>
          <CircleAlert aria-hidden className="size-4 flex-none text-alert" />
          {t('{n} with a problem', { n: broken })}
        </button>
      )}
      {folders.map(({ folder, inside, feeds }) => {
        const isOpen = Boolean(words) || !closed.includes(folder.id)
        if (isShort && !words && shown(inside).length === 0 && !current('folder', folder.id))
          return null
        return (
          <FolderRow
            key={folder.id}
            folder={folder}
            isOpen={isOpen}
            isFixed={Boolean(words)}
            isCurrent={Boolean(current('folder', folder.id))}
            broken={inside.filter(({ error }) => error).length}
          >
            {isOpen && shown(feeds).map((feed) => link(feed, true))}
          </FolderRow>
        )
      })}
      {folders.length > 0 && rest.length > 0 && <div className="h-2" />}
      <div data-folder="">{shown(rest).map((feed) => link(feed))}</div>
      {words && folders.length + rest.length + aside.length === 0 && (
        <p className="px-2.5 text-sm">{t('No feed of this name.')}</p>
      )}
      {isShort && !words && (
        <button type="button" className="tree-row" onClick={() => hidesRead.set(false)}>
          <Eye aria-hidden className="size-4 flex-none" />
          {t('Show all feeds')}
        </button>
      )}
      {aside.length > 0 && (
        <button type="button" className="tree-row" onClick={() => feedWindow.set('aside')}>
          <Archive aria-hidden className="size-4 flex-none" />
          {t('Set aside')}
          <Count value={aside.length} />
        </button>
      )}
    </nav>
  )
}

/** A folder with its feeds below. Its arrow shows and hides them, and its name leads to the articles. */
function FolderRow({
  folder: { id, name, unread },
  isOpen,
  isFixed,
  isCurrent,
  broken,
  children,
}: {
  folder: Folder
  isOpen: boolean
  /** While a search decides what shows. */
  isFixed: boolean
  isCurrent: boolean
  /** How many of its feeds do not work. */
  broken: number
  children: ReactNode
}) {
  return (
    <div data-folder={id}>
      <div className="relative">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={t(isOpen ? 'Close {name}' : 'Open {name}', { name })}
          disabled={isFixed}
          className="absolute inset-y-0 start-0 z-1 grid w-8 place-items-center"
          onClick={() => foldOrOpen(id)}
        >
          <FoldArrow isOpen={isOpen} className="size-3.5" />
        </button>
        <a
          href={pathOf({ view: 'folder', id })}
          aria-current={isCurrent ? 'page' : undefined}
          className="tree-row ps-8 font-semibold"
        >
          <span className="min-w-0 truncate">{name}</span>
          {!isOpen && broken > 0 && (
            <CircleAlert
              role="img"
              aria-label={t('{n} with a problem', { n: broken })}
              className="size-3.5 flex-none text-alert"
            />
          )}
          <Count value={unread} />
        </a>
      </div>
      {children}
    </div>
  )
}
