import { useClient, useData } from '@flugpost/app/data'
import { keepStill, renewHome, useHome } from '@flugpost/app/home'
import { t } from '@flugpost/app/language'
import { useEmptyReason, useRefresh } from '@flugpost/app/lists'
import { useEffect, useLayoutEffect } from 'react'
import { finishMoves } from '../app/moves.ts'
import { cameBack, navigate, pathOf } from '../app/router.ts'
import { PullToRefresh } from '../reading/Pulls.tsx'
import { Broken, Fetching, Newer, openFeeds } from '../reading/trouble.tsx'
import type { ThemeModule } from '../themes/types.ts'
import { Button, Empty, Loading, Problem } from '../ui/index.tsx'

/** The story that was opened last on Home. Coming back puts the focus there again. */
let opened: string | undefined
export const rememberOpened = (id: string) => {
  opened = id
}

const homePage = () => document.querySelector<HTMLElement>('.main > .home')

/** Whoever comes back after a while wants to see what is new, and not what was new then. */
function useRenewal() {
  const client = useClient()
  useEffect(() => {
    let left = Date.now()
    const onChange = () => {
      if (document.hidden) left = Date.now()
      else if (Date.now() - left > 5 * 60_000 && !homePage()?.scrollTop) {
        void client.call('home.visit', {}).catch(() => {})
        void renewHome(client).catch(() => {})
      }
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [client])
}

export function HomeScreen({ theme: { Home } }: { theme: ThemeModule }) {
  const { isPending, error, retry, ...home } = useHome(cameBack)
  const client = useClient()
  useRenewal()
  // Runs each time Home comes to the front again.
  useLayoutEffect(() => {
    if (cameBack()) finishMoves(homePage())
    else homePage()?.scrollTo({ top: 0, behavior: 'instant' })
  }, [])
  useEffect(() => {
    if (isPending || !cameBack() || !opened) return
    const path = pathOf({ view: 'home', article: opened })
    // The page scrolls to its old place first.
    const timer = setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      document
        .querySelector<HTMLElement>(`#main a[href="${CSS.escape(path)}"]:not([tabindex="-1"])`)
        ?.focus({ preventScroll: true })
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
  if (isPending) return <Loading />
  if (error) return <Problem error={error} retry={retry} />
  if (home.latest.length === 0) return <Nothing />
  return (
    <>
      <div className="relative top-2 z-2 grid h-0 justify-items-center">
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
}

function Nothing() {
  const refresh = useRefresh(openFeeds)
  const { isWaiting, broken } = useEmptyReason({ view: 'home' })
  const { data: feeds } = useData('feeds.list')
  const hasFeeds = feeds?.feeds.length !== 0
  return (
    <div className="page">
      <div className="page-inner panel page-panel">
        {isWaiting ? (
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
