import { useEffect } from 'react'
import { useData } from './data.ts'
import { t } from './language.ts'
import { toast } from './toast.ts'

/**
 * Nobody looks into the settings while all seems well. So this tells when only the person can make syncing work again:
 * at the start, and after each try to sign in, which is mostly once a day. Not where that is shown anyway. When
 * Cloudflare lets a server do nothing more on a day, it tells how long that lasts.
 */
export function useSyncStopped(isShown: boolean, open: () => void) {
  const { at, error, signedOut, isFull, limitedUntil = 0 } = useData('sync.state').data ?? {}
  const isLimited = Date.now() < limitedUntil
  // biome-ignore lint/correctness/useExhaustiveDependencies: a full storage is tried every few minutes
  useEffect(() => {
    if (!(signedOut || isFull || isLimited) || isShown) return
    toast(`${t('Syncing has stopped.')} ${error}`, {
      tone: 'error',
      action: signedOut ? { label: t('Sign in again'), run: open } : undefined,
    })
  }, [signedOut ? at : isFull || isLimited])
}
