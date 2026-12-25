import { t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { toast } from '@flugpost/app/toast'
import { useEffect, useSyncExternalStore } from 'react'
import { platform } from './platform.ts'

/** Counts how often the permission may have changed, because the system does not say so by itself. */
const looks = store(0)
const lookAgain = () => looks.set((count) => count + 1)
const noticeState = () => platform().noticeState()

/** Whether notifications are allowed, also after someone was asked or comes back from the settings of the system. */
export function useNoticeState() {
  useEffect(() => {
    const look = () => void platform().renewNoticeState?.().then(lookAgain)
    look()
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [])
  return useSyncExternalStore(looks.subscribe, noticeState)
}

/** Asks for permission when nobody has yet. */
export async function mayNotify(): Promise<boolean> {
  const isAllowed = await platform().mayNotify()
  lookAgain()
  return isAllowed
}

/** Asks the browser or the phone for permission and explains what to do when it says no. */
export async function askToNotify(): Promise<boolean> {
  if (await mayNotify()) return true
  const isPhone = platform().kind === 'phone'
  const state = noticeState()
  // Where they are not possible at all, the settings say what to do instead.
  if (state === 'no')
    toast(
      t(
        isPhone
          ? 'Your phone blocks notifications of this app. Allow them in its settings.'
          : 'The browser blocks notifications for this page. Allow them in its settings.',
      ),
      { tone: 'error' },
    )
  // Someone closed the question without an answer, so it can be asked again.
  if (state === 'ask')
    toast(
      t(
        isPhone
          ? 'Your phone has not allowed notifications yet.'
          : 'The browser has not allowed notifications yet.',
      ),
      { tone: 'error' },
    )
  return false
}
