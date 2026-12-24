import { t } from '@flugpost/app/language'
import { useEffect } from 'react'
import { shell } from '../app/shell.ts'
import { Empty } from '../ui/index.tsx'

/** The newest things that Flugpost needs. Whoever has them has everything else too. */
export const isTooOld = !('withResolvers' in Promise && 'union' in Set.prototype)

/** Phones without the Play Store may never have updated the part of Android that shows this page. */
export function TooOld() {
  useEffect(() => shell?.ready(), [])
  return (
    <Empty
      title={t(
        shell ? 'Android System WebView is too old' : 'This browser is too old for Flugpost',
      )}
    >
      {t(
        shell
          ? 'Android shows Flugpost with it. Update it in the store of your phone, then open Flugpost again.'
          : 'Update it, or open Flugpost in another one.',
      )}
    </Empty>
  )
}
