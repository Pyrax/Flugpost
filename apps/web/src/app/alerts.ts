import { useClient, useData } from '@flugpost/app/data'
import { useEffect, useRef } from 'react'
import { keepTold, placeOf, sortNotices } from './notices.ts'
import { platform } from './platform.ts'
import { useRoute } from './router.ts'
import { play } from './sound.ts'

/** Alerts and other news that arrive while the app is open. */
export function useAlerts() {
  const { data: settings } = useData('settings.get')
  const { data: notices, isStale } = useData('notices.list', { status: 'new' })
  const seen = useRef<ReadonlySet<string>>(undefined)
  const client = useClient()
  const route = useRoute()
  useEffect(() => {
    // What was kept from the last time says nothing about what is new since then.
    if (!notices || !settings || isStale) return
    const { channels } = settings.notifications
    const isStart = !seen.current
    const { fresh, told } = sortNotices(
      notices,
      settings,
      seen.current ?? new Set(notices.map(({ id }) => id)),
    )
    seen.current = told
    if (platform().kind === 'phone') keepTold(told)
    if (isStart || fresh.length === 0) return
    // Android has a sound of its own for what arrives while the app is out of sight.
    if (platform().kind !== 'phone' || !document.hidden)
      play(fresh.some(({ kind }) => kind === 'alert') ? 'alert' : 'news')
    if (!channels.includes('app')) return
    void (channels.includes('push') ? isPushedHere() : Promise.resolve(false)).then((isPushed) => {
      if (isPushed) return // Once is enough.
      for (const notice of fresh.slice(0, 3)) platform().notify(notice, placeOf(notice))
    })
  }, [notices, settings, isStale])
  useEffect(() => {
    if (route.view === 'alerts' && notices?.length)
      void client.call('notices.see', {}).catch(() => {})
  }, [route.view, notices, client])
}

async function isPushedHere(): Promise<boolean> {
  const worker = await navigator.serviceWorker?.getRegistration()
  return Boolean(await worker?.pushManager?.getSubscription())
}
