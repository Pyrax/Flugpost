import { useClient, useData } from '@flugpost/app/data'
import { forgetTimes } from '@flugpost/app/language'
import { useEffect, useState } from 'react'
import { useRoute } from './router.ts'
import { followTimeZone, zoneHere } from './zone.ts'

/** Whether a new page would take something away: words in a field, an open window or what is playing. */
const isInUse = () =>
  Boolean(document.querySelector('dialog[open]')) ||
  [...document.querySelectorAll<HTMLMediaElement>('audio, video')].some(({ paused }) => !paused) ||
  [
    ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'textarea, input:not([type]), input:is([type="text"], [type="search"], [type="email"], [type="url"], [type="password"])',
    ),
  ].some(({ value }) => value)

/**
 * Follows the clock of this device, and tells for which time zone the page has to be drawn. A phone may keep the page
 * for days, and what was drawn at home would show the times of home. While the page is in use, this waits until the next
 * one is opened.
 */
export function useTimeZone(): string {
  const client = useClient()
  const route = useRoute()
  const { data: settings } = useData('settings.get')
  const known = settings?.timeZone
  const [drawn, setDrawn] = useState(zoneHere)
  useEffect(() => {
    if (!known) return
    const look = () => document.hidden || void followTimeZone(client).catch(() => {})
    look()
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [client, known])
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page may no longer be in use
  useEffect(() => {
    const look = () => {
      const here = zoneHere()
      if (document.hidden || here === drawn) return
      forgetTimes()
      if (!isInUse()) setDrawn(here)
    }
    look()
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [route, drawn])
  return drawn
}
