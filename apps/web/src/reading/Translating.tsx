import { t } from '@flugpost/app/language'
import type { Translation } from '@flugpost/app/translation'
import type { Article } from '@flugpost/core'
import type { ReactNode } from 'react'
import { Spinner } from '../ui/index.tsx'
import { useRewrite } from './Rewrite.tsx'

/** What there is to know about a version by AI, and the way to another one. */
const Note = ({ children, label, run }: { children: ReactNode; label?: string; run(): void }) => (
  <p className="mb-6 text-[0.9375rem] text-muted" role="status">
    {children}{' '}
    {label && (
      <button
        type="button"
        className="ms-1 text-accent underline-offset-4 hover:underline"
        onClick={run}
      >
        {label}
      </button>
    )}
  </p>
)

const edited = () => t('The website has edited this article since.')

/** What goes with the paragraphs that are translated already: more are on their way, or why there are none. */
export function Translating({
  language,
  isRest,
  isWaiting,
  isOld,
  problem,
  tryAgain,
}: Translation & {
  /** The text on the screen is from before an edit. */
  isOld: boolean
}) {
  if (!problem && !isWaiting)
    return (
      <p className="rest" role="status">
        <Spinner />{' '}
        {isRest ? t('Translating the rest') : t('Translating into {language}', { language })}
      </p>
    )
  return (
    <Note label={t('Translate again')} run={tryAgain}>
      {isOld && edited()} {problem && t('The translation has stopped: {problem}', { problem })}
    </Note>
  )
}

/** Goes with a version that someone has asked for, because that one stays until they want another. */
export function Outdated({ article }: { article: Article }) {
  const { rewrite, isBusy } = useRewrite(article)
  const { style, isOutdated } = article.change ?? {}
  const label = t(style === 'translate' ? 'Translate again' : 'Rewrite it')
  return (
    <Note
      label={style && isOutdated && !isBusy ? label : undefined}
      run={() => style && void rewrite(style)}
    >
      {edited()} {isBusy && <Spinner />}
    </Note>
  )
}
