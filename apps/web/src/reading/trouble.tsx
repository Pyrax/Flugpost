import { holdsRows, queries, useClient } from '@flugpost/app/data'
import { renewHome } from '@flugpost/app/home'
import { t } from '@flugpost/app/language'
import { newerLabel, refreshing, useRefresh } from '@flugpost/app/lists'
import { useWaitsForWifi } from '@flugpost/app/pictures'
import { ArrowUp, RefreshCw } from 'lucide-react'
import { type CSSProperties, Suspense, useEffect } from 'react'
import { feedWindow } from '../app/beside.ts'
import { FindFeed } from '../app/parts.tsx'
import { isSingle } from '../app/platform.ts'
import { leadTo, readRoute, uncover, useRoute } from '../app/router.ts'
import { isAtTop } from '../app/scroll.ts'
import { say } from '../app/wait.ts'
import { Button, cx, Empty, IconButton, Spinner } from '../ui/index.tsx'

/** Leads to what is wrong with each feed. A window says it where the feeds have no page of their own. */
function showBroken() {
  if (isSingle()) return leadTo({ view: 'feeds' })
  uncover()
  feedWindow.set('broken')
}

/**
 * Checks the feeds of the page that someone looks at. It takes in what came as long as they wait at its top. Whoever has
 * gone on reading keeps the page, and is offered the new articles.
 */
export function useRefreshHere() {
  const client = useClient()
  const isAtHome = () => readRoute().view === 'home'
  const takeIn = async () => {
    if (!isAtTop()) return
    if (isAtHome()) return renewHome(client).catch(() => {})
    await queries.refetchQueries({ type: 'active', predicate: holdsRows })
  }
  return useRefresh(showBroken, takeIn, () => offered, isAtHome)
}

/** Checks the feed that is open, or all of them. */
export function useCheck() {
  const { view, id } = useRoute()
  const refresh = useRefreshHere()
  return () => void refresh(view === 'feed' ? id : undefined)
}

export function CheckNow({ className }: { className?: string }) {
  const busy = refreshing.use()
  const check = useCheck()
  return (
    <IconButton
      label={t('Check for new articles')}
      shortcut="r"
      className={className}
      // One that is `disabled` would lose the focus of the keyboard.
      aria-disabled={Boolean(busy)}
      onClick={check}
    >
      <RefreshCw className={cx('size-[1.1rem]', busy && 'animate-spin')} />
    </IconButton>
  )
}

/** Shows quietly how many feeds have been checked. Nobody has to wait for it. */
export function Checking() {
  const busy = refreshing.use()
  const isBusy = Boolean(busy)
  // Said once, and not again with every feed. A message tells how it ended.
  useEffect(() => {
    if (isBusy) say(t('Checking your feeds'))
  }, [isBusy])
  if (!busy) return null
  const { done, total } = busy
  return (
    <div
      className="checking"
      role="progressbar"
      aria-label={t('Checking your feeds')}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      style={{ '--part': total > 0 ? done / total : 0 } as CSSProperties}
    />
  )
}

/** Feeds that were never visited are on their way, or wait for Wi-Fi, such as those that came from another device. */
export function Fetching() {
  const busy = refreshing.use()
  const isWaiting = useWaitsForWifi()
  const check = useCheck()
  if (isWaiting && !busy)
    return (
      <Empty
        title={t('Waiting for Wi-Fi')}
        action={<Button onClick={check}>{t('Check for new articles')}</Button>}
      >
        {t('You chose to load news only on Wi-Fi.')}
      </Empty>
    )
  return (
    <Empty title={t('Fetching your first articles')} action={<Spinner className="size-6" />}>
      {t('This takes a few seconds. They appear here on their own.')}
      {busy && busy.total > 4 && (
        <span className="mt-1 block tabular-nums">{t('{done} of {total} feeds', busy)}</span>
      )}
    </Empty>
  )
}

/** Says that nothing could be loaded and why, instead of pretending that there is no news. */
export function Broken({ broken }: { broken: { id: string; title: string; error: string }[] }) {
  const refresh = useRefreshHere()
  const { view } = useRoute()
  const [first, ...others] = broken
  if (!first) return null
  const isOne = others.length === 0
  return (
    <Empty
      title={
        isOne
          ? t('{name} could not be loaded', { name: first.title })
          : t('None of your feeds could be loaded')
      }
      action={
        <>
          <Button look="solid" onClick={() => void refresh(isOne ? first.id : undefined)}>
            {t('Try again')}
          </Button>
          {view === 'feed' ? (
            <Suspense>
              <FindFeed id={first.id} />
            </Suspense>
          ) : (
            <Button onClick={showBroken}>{t('Show your feeds')}</Button>
          )}
        </>
      }
    >
      {isOne ? first.error : t('Check your connection, or see what is wrong with each of them.')}
    </Empty>
  )
}

/** What the button on the page says. Whoever pulls the page down instead gets these too. */
let offered = 0

/** Offers what has arrived, without moving the page under the reader. */
export function Newer({ count, onShow }: { count: number; onShow: () => void }) {
  useEffect(() => {
    offered = count
    return () => {
      offered = 0
    }
  }, [count])
  if (count === 0) return null
  return (
    <button
      type="button"
      className="button button-solid button-small h-8 shadow-lg"
      onClick={onShow}
    >
      <ArrowUp className="size-4" />
      {newerLabel(count)}
    </button>
  )
}
