import { useParts, type useWholeArticle } from '@flugpost/app/article'
import { t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import type { Article } from '@flugpost/core'
import type { MainThread } from '@lynx-js/types'
import { ChevronsUp, ExternalLink } from 'lucide'
import { useEffect, useMemo, useState } from 'react'
import { times, useFlight } from '../ui/flight.tsx'
import { Button, Icon, Spinner, Tap } from '../ui/index.tsx'
import { useArticleActions } from './actions.ts'
import { Content } from './Content.tsx'

/** Whoever has pulled up once needs no hint anymore. */
export const pulled = store(false, 'pulled')

export type WholeArticle = ReturnType<typeof useWholeArticle>

/** This many blocks fill the screen. The others follow when the article has arrived. */
const first = 6

/** What the feed sent stays at the top. The whole article follows below it, by itself or on demand. */
export function Text({
  article,
  whole,
  showsMinutes,
  fill,
  isEnough,
}: {
  article: Article
  whole: WholeArticle
  /** The facts at the top do not tell how long the whole article is. */
  showsMinutes: boolean
  fill: { current: MainThread.Element | null }
  isEnough: boolean
}) {
  const { start, rest, goesOn } = useParts(article)
  const { phase } = useFlight()
  const hasArrived = useLater(phase === 'here', times.photo)
  const [wasWhole] = useState(whole.state === 'here')
  const top = useMemo(() => start.slice(0, first), [start])
  const others = useMemo(
    () => [...start.slice(first), ...(goesOn ? rest : [])],
    [start, rest, goesOn],
  )
  const isComing = whole.state === 'loading' && whole.isAutomatic
  const hasOwnRest = !goesOn && rest.length > 0
  return (
    <view className="flex flex-col gap-4">
      <Content nodes={top} />
      {hasArrived && others.length > 0 ? (
        <view className={wasWhole ? undefined : 'appear'}>
          <Content nodes={others} />
        </view>
      ) : null}
      {isComing || hasOwnRest ? (
        <Seam minutes={showsMinutes ? article.minutes : undefined} isComing={isComing} />
      ) : null}
      {hasArrived && hasOwnRest ? (
        <view className={wasWhole ? undefined : 'appear'}>
          <Content nodes={rest} />
        </view>
      ) : null}
      {whole.state === 'here' || isComing ? null : (
        <More article={article} whole={whole} fill={fill} isEnough={isEnough} />
      )}
    </view>
  )
}

/** The line between what the feed sent and what the website adds. It is there first, so that nothing jumps. */
const Seam = ({ minutes, isComing }: { minutes?: number | null; isComing: boolean }) => (
  <view className="mt-2 flex flex-row items-center gap-3">
    <view className="flex-1 bg-line" style={{ height: '1px' }} />
    {isComing ? <Spinner color="muted" size={13} /> : null}
    <text className="text-muted text-xs">
      {isComing
        ? t('Loading the whole article')
        : [t('The whole article'), minutes && t('{n} min', { n: minutes })]
            .filter(Boolean)
            .join('\u00A0\u00A0 ')}
    </text>
    <view className="flex-1 bg-line" style={{ height: '1px' }} />
  </view>
)

/** Turns true some time after its value did. */
export function useLater(value: boolean, ms: number): boolean {
  const [later, setLater] = useState(false)
  useEffect(() => {
    if (!value) return
    const timer = setTimeout(() => setLater(true), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return later
}

/** The way from the teaser to the whole article: tap the button, or pull the page up. */
function More({
  article,
  whole: { state, reason, load },
  fill,
  isEnough,
}: {
  article: Article
  whole: WholeArticle
  fill: { current: MainThread.Element | null }
  isEnough: boolean
}) {
  const actions = useArticleActions()
  const knowsPull = pulled.use()
  const isLoading = state === 'loading'
  if (state === 'refused')
    return (
      <view className="mt-2 flex flex-col gap-3">
        <text className="text-muted text-sm leading-snug">{reason ?? ''}</text>
        <view className="flex flex-row items-center gap-2">
          <Button small icon={ExternalLink} onTap={() => actions.openOriginal(article)}>
            {t('Read on the website')}
          </Button>
          <Button small look="quiet" onTap={() => void load()}>
            {t('Try again')}
          </Button>
        </view>
      </view>
    )
  return (
    <view className="mt-3 flex flex-col gap-2">
      <Tap
        onTap={() => void load()}
        disabled={isLoading}
        className="relative flex h-12 flex-row items-center justify-center gap-2 overflow-hidden rounded-ui bg-accent"
      >
        <view
          main-thread:ref={fill}
          className="absolute top-0 bottom-0 left-0 bg-on-accent"
          style={{ width: '0%', opacity: 0.22 }}
        />
        {isLoading ? (
          <Spinner color="onAccent" size={16} />
        ) : (
          <Icon icon={ChevronsUp} color="onAccent" size={18} />
        )}
        <text className="font-strong text-base text-on-accent">
          {isLoading
            ? t('Loading the whole article')
            : isEnough
              ? t('Let go to read on')
              : t('Read the whole article')}
        </text>
      </Tap>
      {knowsPull ? null : <text className="text-center text-muted text-xs">{t('Or pull up')}</text>}
    </view>
  )
}
