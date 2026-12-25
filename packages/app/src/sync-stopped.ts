import { useEffect } from 'react'
import { useData } from './data.ts'
import { t } from './language.ts'
import { toast } from './toast.ts'

/**
 * Nobody looks into the settings while all seems well. So this tells when only the person can make syncing work again:
 * at the start, and after each try to sign in, which is mostly once a day. Not where that is shown anyway.
 */
export function useSyncStopped(isShown: boolean, open: () => void) {
  const { at, error, signedOut, isFull } = useData('sync.state').data ?? {}
  // biome-ignore lint/correctness/useExhaustiveDependencies: a full storage is tried every few minutes
  useEffect(() => {
    if (!(signedOut || isFull) || isShown) return
    toast(`${t('Syncing has stopped.')} ${error}`, {
      tone: 'error',
      action: signedOut ? { label: t('Sign in again'), run: open } : undefined,
    })
  }, [signedOut ? at : isFull])
}
