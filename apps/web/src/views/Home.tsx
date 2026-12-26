import { keepStill, useClient, useData } from '@flugpost/app/data'
import { isOnHome } from '@flugpost/app/folders'
import { renewHome, useHome } from '@flugpost/app/home'
import { t } from '@flugpost/app/language'
import { useEmptyReason } from '@flugpost/app/lists'
import { shown } from '@flugpost/app/shown'
import { memo, useEffect, useLayoutEffect, useRef } from 'react'
import { finishMoves } from '../app/moves.ts'
import { cameBack, navigate, returnTo } from '../app/router.ts'
import { rowsInSight } from '../app/scroll.ts'
import { Filters, StopLine } from '../reading/Filters.tsx'
import { useSameLine } from '../reading/open.tsx'
import { PullToRefresh } from '../reading/Pulls.tsx'
import { Broken, Fetching, Newer, useRefreshHere } from '../reading/trouble.tsx'
import { FoldersHere, isChoosing } from '../themes/FoldersHere.tsx'
import type { ThemeModule } from '../themes/types.ts'
import { Button, Empty, Loading, Problem } from '../ui/index.tsx'

/** The story that was opened last on Home. Coming back puts the focus there again. */
let opened: string | undefined
/** The one that Home led to, before someone went on to others. Empty while nothing was opened since Home was here. */
let first: string | undefined
export const rememberOpened = (id: string) => {
  first ??= id
  opened = id
}

const homePage = () => document.querySelector<HTMLElement>('.main > .home')

/** The large ones come first, and the rows that follow them are many. */
const storiesNear = (box: HTMLElement) => [...box.querySelectorAll('.story'), ...rowsInSight(box)]

/** Whoever comes back after a while wants to see what is new, and not what was new then. */
function useRenewal() {
  const client = useClient()
  useEffect(() => {
    let left = Date.now()
    const onChange = () => {
      if (document.hidden) left = Date.now()
      else if (Date.now() - left > 5 * 60_000 && !homePage()?.scrollTop)
        void renewHome(client).catch(() => {})
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [client])
}

/** The article on the page. A theme may show other links to it, such as the dots in Station, but those are not read. */
const storyOf = (id: string) =>
  homePage()?.querySelector<HTMLElement>(`:is(.story, .row)[data-id="${CSS.escape(id)}"]`)

/**
 * Whoever reads one story after the other goes through the page the way it looks, wherever a theme puts something. A theme
 * that changes its stories by itself uses this too.
 */
export function useReadingOrder(all: string[]) {
  // The alerts and other things come a little later and move stories, so this looks again whenever the page has changed.
  useEffect(() => {
    const places = [...(homePage()?.querySelectorAll<HTMLElement>('[data-id]') ?? [])].map(
      (story) => {
        const { top, left } = story.getBoundingClientRect()
        return { id: story.dataset.id ?? '', line: Math.round(top / 16), left }
      },
    )
    places.sort((a, b) => a.line - b.line || a.left - b.left)
    const ids = [...new Set([...places.map(({ id }) => id), ...all])]
    const { list, ids: before } = shown.get()
    if (list.view === 'home' && before.join() === ids.join()) return
    shown.set({ list: { view: 'home' }, ids })
  })
}

/** The value, or the one from before for as long as it is kept. */
function useKept<Value>(now: Value, isKept: boolean): Value {
  const last = useRef(now)
  if (!isKept) last.current = now
  return last.current
}

/** Behind another page, and while an article flies out of it or back, there is nothing on it to make again. */
export const HomeScreen = memo(function HomeScreen({ theme: { Home } }: { theme: ThemeModule }) {
  const { isPending, error, retry, ...home } = useHome(cameBack)
  const client = useClient()
  useRenewal()
  useReadingOrder(home.ids)
  // Before the stories are here, and with another theme, the page is another one.
  const goToLine = useSameLine(homePage, storiesNear, home.latest.length > 0 && Home)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs each time Home comes to the front again
  useLayoutEffect(() => {
    const led = first
    first = undefined
    // Also before a new visit, or the page would do it by itself a little later and leave its top.
    const isTurned = goToLine()
    if (!cameBack()) {
      homePage()?.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    finishMoves(homePage())
    // Whoever went on from one article to the next comes back to the last one, and after a turn of the phone to theirs.
    const goal = opened && led && (opened !== led || isTurned) ? storyOf(opened) : undefined
    if (goal || isTurned) returnTo('page', goal, isTurned)
  }, [])
  useEffect(() => {
    if (isPending || !cameBack() || !opened) return
    const story = storyOf(opened)
    // The page scrolls to its old place first.
    const timer = setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      story?.focus({ preventScroll: true })
    }, 150)
    return () => clearTimeout(timer)
  }, [isPending])
  useEffect(() => {
    const onScroll = ({ target }: Event) => {
      if (target instanceof Element && target.scrollTop > 40) keepStill()
    }
    addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => removeEventListener('scroll', onScroll, { capture: true })
  }, [])
  const isEmpty = home.latest.length === 0
  const wasEmpty = useKept(isEmpty, isChoosing.use())
  if (isPending) return <Loading />
  if (error)
    return (
      <div className="page">
        <div className="page-inner panel page-panel">
          <Problem error={error} retry={retry} />
        </div>
      </div>
    )
  if (isEmpty || wasEmpty) return <Nothing />
  return (
    <>
      <div className="relative top-2 z-2 grid h-0 justify-items-center">
        <h1 className="sr-only">{t('Front page')}</h1>
        <PullToRefresh box={homePage} of={Home} />
        <Newer
          count={home.newer}
          onShow={() => {
            homePage()?.scrollTo({ top: 0 })
            void renewHome(client).catch(() => {})
          }}
        />
      </div>
      <Home home={home} />
    </>
  )
})

function Nothing() {
  const refresh = useRefreshHere()
  const { isWaiting, isAllOff: isOff, broken } = useEmptyReason({ view: 'home' })
  const isAllOff = useKept(isOff, isChoosing.use())
  const { data: feeds } = useData('feeds.list')
  const hasFeeds = feeds?.feeds.length !== 0
  const isAnyOff = feeds?.folders.some((folder) => !isOnHome(folder))
  return (
    <div className="page">
      <StopLine />
      {/* What is not on Home is still in the lists, and on a phone this line leads there. */}
      {isAnyOff && <Filters route={{ view: 'home' }} />}
      <div className="page-inner panel page-panel">
        {isAllOff ? (
          <Empty
            title={t('No feed is shown on Home')}
            action={<FoldersHere className="button button-solid" />}
          >
            {t('Choose folders with feeds in them, and their articles appear here.')}
          </Empty>
        ) : isWaiting ? (
          <Fetching />
        ) : broken.length > 0 ? (
          <Broken broken={broken} />
        ) : (
          <Empty
            title={hasFeeds ? t('Nothing here yet') : t('You have no feeds yet')}
            action={
              <>
                <Button look="solid" onClick={() => navigate({ view: 'feeds', id: 'discover' })}>
                  {t('Discover feeds')}
                </Button>
                {hasFeeds && isAnyOff && <FoldersHere className="button button-line" />}
                {hasFeeds ? (
                  <Button onClick={() => void refresh()}>{t('Check for new articles')}</Button>
                ) : (
                  <Button onClick={() => navigate({ view: 'feeds', id: 'add' })}>
                    {t('Add a website')}
                  </Button>
                )}
              </>
            }
          >
            {hasFeeds
              ? t('Articles appear here as soon as your feeds have some.')
              : t('Choose some, and their articles appear here.')}
          </Empty>
        )}
      </div>
    </div>
  )
}
