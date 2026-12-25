import { useData } from '@flugpost/app/data'
import { editedFolder } from '@flugpost/app/folders'
import { t } from '@flugpost/app/language'
import { FolderPlus } from 'lucide-react'
import { Suspense, useLayoutEffect, useRef } from 'react'
import { useAlertCount } from '../app/alerts.ts'
import { Stopped } from '../app/parts.tsx'
import { cameBack, pathOf, type Route } from '../app/router.ts'
import { Pointed } from '../mouse/late.tsx'
import { Count } from '../ui/index.tsx'
import { Swipes } from './Swipes.tsx'

/** How far the line was moved. It is the same line above the front page and above a list. */
let moved = 0

/**
 * Home as the front page, or as a list of everything unread or of one folder. It stands above both on a phone, and above
 * the lists wherever there is no room for the feeds beside them.
 */
export function Filters({ route }: { route: Route }) {
  const { data } = useData('feeds.list')
  const alerts = useAlertCount()
  const line = useRef<HTMLElement>(null)
  const { view, id } = route
  const feed = view === 'feed' ? data?.feeds.find((feed) => feed.id === id) : undefined
  /** The choice that the line has moved to. After that it stays where the reader moves it. */
  const placed = useRef('')
  // Home stays behind other pages, and a new visit begins with the front page also in this line.
  useLayoutEffect(() => {
    if (!cameBack()) placed.current = ''
  }, [])
  // Another choice may be out of sight, also one that comes a little later or stood behind an open article.
  useLayoutEffect(() => {
    const box = line.current
    // Another size of the text moves all of them.
    const choice = `${view} ${id} ${Boolean(feed)} ${document.documentElement.dataset.text}`
    if (placed.current === choice || !box?.clientWidth) return
    const chosen = box.querySelector<HTMLElement>('[aria-current]')
    if (!chosen) return
    placed.current = choice
    // A long name needs the room of its neighbour itself, and its number ends before the line fades out.
    const free = box.clientWidth - chosen.offsetWidth - 28
    const start = chosen.offsetLeft - Math.max(8, Math.min(56, free))
    const end = chosen.offsetLeft + chosen.offsetWidth + 56 - box.clientWidth
    box.scrollLeft = Math.min(start, Math.max(end, moved))
  })

  const ofFeed = feed && {
    to: { view: 'feed', id: feed.id } as const,
    label: feed.title,
    count: feed.unread,
  }
  const folders = (data?.folders ?? []).flatMap((folder) => [
    { to: { view: 'folder', id: folder.id } as const, label: folder.name, count: folder.unread },
    ...(ofFeed && feed.folderId === folder.id ? [ofFeed] : []),
  ])
  const choices: { to: Route; label: string; count?: number }[] = [
    { to: { view: 'home' }, label: t('Front page') },
    { to: { view: 'unread' }, label: t('Unread'), count: data?.unread },
    ...(ofFeed && !feed.folderId ? [ofFeed] : []),
    ...folders,
    { to: { view: 'all' }, label: t('All articles') },
    { to: { view: 'alerts' }, label: t('Alerts'), count: alerts },
  ]
  return (
    <nav
      ref={line}
      className="filters"
      aria-label={t('What to show')}
      onScroll={({ currentTarget }) => {
        moved = currentTarget.scrollLeft
      }}
      // A mouse has only one wheel. Above a list nothing else can scroll there.
      onWheel={({ currentTarget, deltaY }) => {
        if (view !== 'home') currentTarget.scrollLeft += deltaY
      }}
      // For the keys: a browser moves nothing when the edge of a choice is in sight already.
      onFocus={({ target }) => {
        if (target.matches(':focus-visible'))
          target.scrollIntoView({ block: 'nearest', inline: 'center' })
      }}
    >
      {choices.map(({ to, label, count }) => (
        <a
          key={pathOf(to)}
          href={pathOf(to)}
          className="filter"
          aria-current={to.view === view && to.id === id ? 'page' : undefined}
        >
          <span className="truncate">{label}</span>
          <Count value={count} />
        </a>
      ))}
      {data && data.feeds.length > 0 && (
        <button type="button" className="filter filter-new" onClick={() => editedFolder.set({})}>
          <FolderPlus className="size-4" /> {t('New folder')}
        </button>
      )}
    </nav>
  )
}

/** Says why nothing new comes when nothing can be kept, on a full disk for example. */
export function StopLine() {
  const { data } = useData('storage.state', {}, { every: (now) => (now?.kind ? 5 * 60_000 : 0) })
  if (!data?.kind) return null
  return (
    <Suspense>
      <Stopped stop={{ ...data, kind: data.kind }} />
    </Suspense>
  )
}

/** What every front page has besides the stories of its theme. */
export const HomeTools = () => (
  <>
    <Swipes />
    <Pointed />
    <StopLine />
    <Filters route={{ view: 'home' }} />
  </>
)
