import { compareQuestion, openChat } from '@flugpost/app/chat'
import { useData } from '@flugpost/app/data'
import type { HomeModel } from '@flugpost/app/home'
import { plural, t } from '@flugpost/app/language'
import { listenToMarkdown } from '@flugpost/app/speech'
import type { ArticleRow } from '@flugpost/core'
import type { StandardProps } from '@lynx-js/types'
import { Volume2 } from 'lucide'
import type { ReactNode } from 'react'
import { AiText } from '../reading/Content.tsx'
import { Meta } from '../reading/Row.tsx'
import { useRows } from '../reading/useRows.ts'
import { navigate } from '../router.ts'
import { cx, Icon, Photo, Tap } from '../ui/index.tsx'

const home = { view: 'home' } as const

/** A story on the front page as one thing to tap. A long press opens its menu, as in every list. */
export function StoryTap({
  article,
  children,
  className,
  style,
}: {
  article: ArticleRow
  children: ReactNode
  className?: string
  style?: StandardProps['style']
}) {
  const { handlers } = useRows(home)
  return (
    <Tap
      role="link"
      onTap={() => handlers.onOpen(article)}
      onHold={() => handlers.onMenu(article)}
      className={className}
      style={style}
    >
      {children}
    </Tap>
  )
}

export const titleOf = (article: ArticleRow) => article.title || article.excerpt || t('Untitled')

export const StoryMeta = ({
  article,
  home,
  time,
  form,
  className,
}: {
  article: ArticleRow
  home: HomeModel
  time?: boolean
  form?: 'line' | 'apart' | 'card'
  className?: string
}) => {
  const { data: settings } = useData('settings.get')
  return (
    <Meta
      article={article}
      outlet={home.outletOf(article)}
      alert={home.isAlert(article)}
      time={time}
      minutes={settings?.list.minutes ?? true}
      form={form}
      className={className}
    />
  )
}

/** A headline with its photo beside it. */
export const SmallStory = ({
  article,
  home,
  round = 'rounded-ui',
  reverse,
  style,
}: {
  article: ArticleRow
  home: HomeModel
  round?: string
  reverse?: boolean
  style?: StandardProps['style']
}) => (
  <StoryTap
    article={article}
    className={cx(
      'flex items-center gap-4 border-line border-t py-3.5',
      reverse ? 'flex-row-reverse' : 'flex-row',
    )}
    style={style}
  >
    {article.imageUrl ? (
      <Photo
        of={article.id}
        src={article.imageUrl}
        className={round}
        style={{ width: '6.2rem', height: '4.6rem', flexShrink: 0 }}
      />
    ) : null}
    <view className="flex min-w-0 flex-1 flex-col gap-1.5">
      <text
        className={cx(
          'font-strong text-base leading-tight',
          article.read ? 'text-muted' : 'text-ink',
        )}
        text-maxline="3"
      >
        {titleOf(article)}
      </text>
      <StoryMeta article={article} home={home} form="apart" />
    </view>
  </StoryTap>
)

/** What happened since the last visit, in a few lines. */
export function Briefing({ home, scene }: { home: HomeModel; scene?: boolean }) {
  const { briefing } = home
  if (!briefing?.content) return null
  return (
    <view
      className={cx('flex flex-col gap-3', scene && 'on-scene')}
      accessibility-label={t('Briefing')}
    >
      <AiText
        text={briefing.content}
        sources={briefing.sources}
        small
        bare
        className={scene ? 'text-scene' : 'text-ink'}
      />
      <view className="flex flex-row items-center gap-4">
        {briefing.model ? (
          <text className={cx('text-xs', scene ? 'text-scene-muted' : 'text-muted')}>
            {t('Written by AI')}
          </text>
        ) : null}
        <Tap
          onTap={() => listenToMarkdown('briefing', t('Briefing'), briefing.content)}
          className="flex flex-row items-center gap-1.5 py-3"
        >
          <Icon icon={Volume2} color={scene ? 'onScene' : 'muted'} size={15} />
          <text className={cx('text-xs', scene ? 'text-scene-muted' : 'text-muted')}>
            {t('Read aloud')}
          </text>
        </Tap>
      </view>
    </view>
  )
}

/** The numbers of the day, one short line. */
export function Counts({ home, scene }: { home: HomeModel; scene?: boolean }) {
  const { counts, news } = home
  if (!counts) return null
  const look = scene ? 'text-sm text-scene' : 'text-sm text-muted'
  return (
    <view className="flex flex-row flex-wrap" style={{ columnGap: '1.1rem' }}>
      {news.since ? (
        <Tap role="link" onTap={() => navigate({ view: 'unread' })} className="py-2.5">
          <text className={look}>{t('{n} unread', { n: counts.unread })}</text>
        </Tap>
      ) : null}
      {counts.readToday > 0 ? (
        <text className={cx(look, 'py-2.5')}>{t('{n} read today', { n: counts.readToday })}</text>
      ) : null}
      <Tap
        role="link"
        onTap={() => navigate({ view: 'feeds', id: 'statistics' })}
        className="py-2.5"
      >
        <text className={look}>
          {plural(counts.feedsToday, '{n} active feed', '{n} active feeds')}
        </text>
      </Tap>
    </view>
  )
}

/** Opens a story that several outlets report on, with the assistant beside it when there is one. */
export function useCompare() {
  const { data: ai } = useData('ai.state')
  return (article: ArticleRow) => {
    if (ai?.ready.chat) openChat({ articleId: article.id, send: compareQuestion() })
    else navigate({ view: 'home', article: article.id })
  }
}

export const newsLine = ({ news }: HomeModel) => [news.count, news.since].filter(Boolean).join(' ')
