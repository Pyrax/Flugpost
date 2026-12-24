import { t } from '@flugpost/app/language'
import { Empty } from '../ui/index.tsx'

/**
 * The newest things that Flugpost needs. Whoever has them has everything else too. The app on Android says it by itself,
 * see OldWebView.kt.
 */
export const isTooOld = !('withResolvers' in Promise && 'union' in Set.prototype)

export const TooOld = () => (
  <Empty title={t('This browser is too old for Flugpost')}>
    {t('Update it, or open Flugpost in another one.')}
  </Empty>
)
