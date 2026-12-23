import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import { ask } from './native.ts'

/** Android shows nothing until the person has allowed it once. */
export async function askToNotify(): Promise<boolean> {
  const isAllowed = await ask<boolean>((native, done) => native.allowNotes(done))
  if (!isAllowed)
    toast(t('Android blocks notifications of this app. Allow them in its settings.'), {
      tone: 'error',
    })
  return isAllowed
}
