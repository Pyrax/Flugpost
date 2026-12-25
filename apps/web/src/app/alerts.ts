import { useClient, useData } from '@flugpost/app/data'
import type { Client, Notice } from '@flugpost/core'
import { useEffect, useRef } from 'react'
import { inTurn, keepTold, placeOf, sortNotices, toldBefore } from './notices.ts'
import { platform } from './platform.ts'
import { useRoute } from './router.ts'
import { canPlay, isHeard, play } from './sound.ts'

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
  const alerts = useAlertCount()
  const hasPush = settings?.notifications.channels.includes('push')
  useEffect(() => {
    // The server knows it by its last sign-in, and that may be over.
    if (hasPush)
      void pushHere()
        .then((address) => address && signUpForPush(client, address))
        .catch(() => {})
  }, [client, hasPush])
  useEffect(() => {
    // What was kept from the last time says nothing about what is new since then.
    if (!notices || !settings || isStale) return
    const { channels } = settings.notifications
    const isStart = !seen.current
    const known = seen.current ?? notices.map(({ id }) => id)
    const old = notices.filter(({ createdAt }) => createdAt < since.current).map(({ id }) => id)
    const { fresh, told } = sortNotices(notices, settings, new Set([...known, ...old]))
    seen.current = told
    since.current = (notices.length >= most && notices.at(-1)?.createdAt) || 0
    const isPhone = platform().kind === 'phone'
    // What a phone finds out of sight is told at the end of that work, see client/tell.ts.
    if (isPhone && document.hidden) return
    const tell = () => {
      const before = isPhone ? undefined : toldBefore()
      // Another tab may know a newer one already, so what it wrote stays.
      keepTold(before ? new Set([...before, ...told].slice(-300)) : told)
      const late = fresh.filter(({ id }) => !before?.has(id))
      if (isStart || late.length === 0) return
      // On a phone, a notification would come with a second sound, for something that is on the screen already.
      if (isPhone) return void ringHere(late)
      ring(late)
      if (!channels.includes('app')) return
      void (channels.includes('push') ? pushHere() : Promise.resolve(undefined)).then(
        (isPushed) => {
          if (isPushed) return // Once is enough.
          for (const notice of late.slice(0, 3)) platform().notify(notice, placeOf(notice))
        },
      )
    }
    if (isPhone) tell()
    // A tab that nobody has clicked in yet is silent, so the others come first.
    else setTimeout(inTurn, canPlay() ? 0 : 2000, tell)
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
    if (route.article ? alerts === 0 : route.view !== 'alerts' || !notices?.length) return
    // A phone keeps the page and looks for news while nobody sees it.
    // An alert was seen when its article is open, on whatever page. The others stay new until someone sees the list.
    const see = () =>
      !document.hidden &&
      void client.call('notices.see', { articleId: route.article }).catch(() => {})
    see()
    document.addEventListener('visibilitychange', see)
    return () => document.removeEventListener('visibilitychange', see)
  }, [route.view, route.article, notices, alerts, client])
}

const ring = (notices: Notice[]) =>
  play(notices.some(({ kind }) => kind === 'alert') ? 'alert' : 'news')

/** The server of a phone may have told some of them already, see client/phone.ts, and tells the others if this is silent. */
async function ringHere(notices: Notice[]): Promise<void> {
  if (!isHeard()) return
  const { keepTold: isTold } = platform()
  const known = await Promise.all(notices.map(async (notice) => (await isTold?.(notice)) ?? false))
  const late = notices.filter((_, i) => !known[i])
  if (late.length > 0) ring(late)
}

/** How many alerts nobody has seen yet. */
export const useAlertCount = (): number => useData('feeds.list').data?.alerts ?? 0

/** The address of this browser for push, if someone allowed it here. */
async function pushHere(): Promise<PushSubscription | null | undefined> {
  const worker = await navigator.serviceWorker?.getRegistration()
  return worker?.pushManager?.getSubscription()
}

/** Tells the server where it reaches this browser while Flugpost is closed. */
export async function signUpForPush(client: Client, subscription: PushSubscription): Promise<void> {
  const { endpoint = '', keys } = subscription.toJSON()
  await client.call('push.add', {
    endpoint,
    keys: { p256dh: keys?.p256dh ?? '', auth: keys?.auth ?? '' },
  })
}
