import { t } from '@flugpost/app/language'
import type { Translation } from '@flugpost/app/translation'
import { Spinner } from '../ui/index.tsx'

/** Below the paragraphs that are translated already: more are on their way, or why there are none. */
export function Translating({ language, isRest, isWaiting, problem, tryAgain }: Translation) {
  if (!problem && !isWaiting)
    return (
      <p className="rest" role="status">
        <Spinner />{' '}
        {isRest ? t('Translating the rest') : t('Translating into {language}', { language })}
      </p>
    )
  return (
    <p className="mb-6 text-[0.9375rem] text-muted" role="status">
      {problem
        ? t('The translation has stopped: {problem}', { problem })
        : t('The website has edited this article since.')}{' '}
      <button
        type="button"
        className="ms-1 text-accent underline-offset-4 hover:underline"
        onClick={tryAgain}
      >
        {t('Translate again')}
      </button>
    </p>
  )
}
