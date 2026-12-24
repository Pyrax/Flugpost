import { useClient, useData } from '@flugpost/app/data'
import { useEffect, useRef } from 'react'
import { keepTold, placeOf, sortNotices, toldBefore } from './notices.ts'
import { platform } from './platform.ts'
import { useRoute } from './router.ts'
import { play } from './sound.ts'

/** As many as the engine lists at once. */
const most = 30

/** Alerts and other news that arrive while the app is open. */
export function useAlerts() {
  const { data: settings } = useData('settings.get')
  const { data: notices, isStale } = useData('notices.list', { status: 'new' })
  const seen = useRef<ReadonlySet<string>>(undefined)
  /** When the last notice of a full list came. What moves up behind it is old. */
  const since = useRef(0)
  const client = useClient()
  const route = useRoute()
  useEffect(() => {
    // What was kept from the last time says nothing about what is new since then.
    if (!notices || !settings || isStale) return
    const { channels } = settings.notifications
    const isStart = !seen.current
    const { fresh: unknown, told } = sortNotices(
      notices,
      settings,
      seen.current ?? new Set(notices.map(({ id }) => id)),
    )
    const fresh = unknown.filter(({ createdAt }) => createdAt >= since.current)
    seen.current = told
    since.current = (notices.length >= most && notices.at(-1)?.createdAt) || 0
    const isPhone = platform().kind === 'phone'
    // What a phone finds out of sight is told at the end of that work, see client/tell.ts.
    if (isPhone && document.hidden) return
    if (isPhone) keepTold(told)
    if (isStart || fresh.length === 0) return
    play(fresh.some(({ kind }) => kind === 'alert') ? 'alert' : 'news')
    // On a phone, a notification would come with a second sound, for something that is on the screen already.
    if (isPhone || !channels.includes('app')) return
    void (channels.includes('push') ? isPushedHere() : Promise.resolve(false)).then((isPushed) => {
      if (isPushed) return // Once is enough.
      for (const notice of fresh.slice(0, 3)) platform().notify(notice, placeOf(notice))
    })
  }, [notices, settings, isStale])
  useEffect(() => {
    if (platform().kind !== 'phone') return
    // Whoever comes back sees by themselves what is new.
    // Whatever was told in the meantime makes no sound any more.
    const onReturn = () => {
      if (document.hidden || !seen.current) return
      seen.current = new Set([...seen.current, ...toldBefore()])
      keepTold(seen.current)
    }
    document.addEventListener('visibilitychange', onReturn)
    return () => document.removeEventListener('visibilitychange', onReturn)
  }, [])
  useEffect(() => {
    if (route.view !== 'alerts' || !notices?.length) return
    // A phone keeps the page and looks for news while nobody sees it.
    // A notification leads to one article. The others stay new until someone sees the list.
    const see = () =>
      !document.hidden &&
      void client.call('notices.see', { articleId: route.article }).catch(() => {})
    see()
    document.addEventListener('visibilitychange', see)
    return () => document.removeEventListener('visibilitychange', see)
  }, [route.view, route.article, notices, client])
}

/** How many alerts nobody has seen yet. */
export function useAlertCount(): number {
  const { data: notices } = useData('notices.list', { status: 'new' })
  return notices?.filter(({ kind }) => kind === 'alert').length ?? 0
}

async function isPushedHere(): Promise<boolean> {
  const worker = await navigator.serviceWorker?.getRegistration()
  return Boolean(await worker?.pushManager?.getSubscription())
}
