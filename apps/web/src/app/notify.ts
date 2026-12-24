import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import { platform } from './platform.ts'

/** Asks the browser or the phone for permission and explains what to do when it says no. */
export async function askToNotify(): Promise<boolean> {
  if (await platform().mayNotify()) return true
  // Where they are not possible at all, the settings say what to do instead.
  if (platform().noticeState() !== 'never')
    toast(
      t(
        platform().kind === 'phone'
          ? 'Your phone blocks notifications of this app. Allow them in its settings.'
          : 'The browser blocks notifications for this page. Allow them in its settings.',
      ),
      { tone: 'error' },
    )
  return false
}
