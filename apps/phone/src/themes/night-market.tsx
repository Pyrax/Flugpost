import { t } from '@flugpost/app/language'
import type { Article, ArticleRow } from '@flugpost/core'
import street from '@flugpost/themes/pictures/night-market/street.webp'
import streetLight from '@flugpost/themes/pictures/night-market/street-light.webp'
import type { StandardProps } from '@lynx-js/types'
import type { ReactNode } from 'react'
import { useMode } from '../look.ts'
import { Fly, Glitch, useFlight } from '../ui/flight.tsx'
import { cx, Photo } from '../ui/index.tsx'
import { Briefing, Counts, newsLine, SmallStory, StoryMeta, StoryTap, titleOf } from './parts.tsx'
import type { PhoneTheme } from './types.ts'

const shape = (cut: number, upper = true, lower = true) => {
  const [up, low] = [upper ? cut : 0, lower ? cut : 0]
  return `polygon(0px 0px, calc(100% - ${up}px) 0px, 100% ${up}px, 100% 100%, ${low}px 100%, 0px calc(100% - ${low}px))`
}

/** A panel with two cut corners and a thin edge. */
const Cut = ({
  cut = 18,
  edge = 'bg-line',
  fill = 'bg-panel',
  className,
  style,
  children,
}: {
  cut?: number
  edge?: string
  fill?: string
  className?: string
  style?: StandardProps['style']
  children: ReactNode
}) => (
  <view className={edge} style={{ clipPath: shape(cut), padding: '1.5px' }}>
    <view
      className={cx('relative overflow-hidden', fill, className)}
      style={{ clipPath: shape(cut - 0.9), ...(style as object) }}
    >
      {children}
    </view>
  </view>
)

const Lead = ({ article, meta }: { article: ArticleRow; meta: ReactNode }) => (
  <StoryTap article={article}>
    <Cut cut={32} edge="bg-accent" fill="market-lead" style={{ height: '25rem' }}>
      {article.imageUrl ? (
        <Photo of={article.id} src={article.imageUrl} className="absolute inset-0 h-full w-full" />
      ) : null}
      <view className="absolute right-0 bottom-0 left-0 flex flex-col px-6 pt-16 pb-6 market-shade">
        <text className="glitch font-head text-3xl leading-head tracking-head" text-maxline="5">
          {titleOf(article)}
        </text>
        <view className="mt-2.5">{meta}</view>
      </view>
    </Cut>
  </StoryTap>
)

function Street({ strip }: { strip?: boolean }) {
  const isDark = useMode() === 'dark'
  return (
    <view className="absolute inset-0 overflow-hidden bg-bg">
      <image
        src={isDark ? street : streetLight}
        mode="aspectFill"
        className="absolute left-0 w-full"
        style={strip ? { top: '-160px', height: '520px' } : { top: '0px', height: '100%' }}
      />
      <view className={cx('absolute inset-0', isDark ? 'market-sky' : 'market-dawn')} />
    </view>
  )
}

/** The photo grows out of its stall, and flickers once like a neon sign that is switched on. */
function Sign({ article: { imageUrl } }: { article: Article }) {
  const { phase } = useFlight()
  return (
    <Fly style={{ clipPath: shape(26, false) }}>
      {(onReady) => (
        <view className="relative w-full" style={{ aspectRatio: 1.6 }}>
          <Photo src={imageUrl} onReady={onReady} className="absolute inset-0" />
          {phase === 'here' && imageUrl ? (
            <Glitch src={imageUrl} tint="glitch-neon" className="absolute inset-0" />
          ) : null}
        </view>
      )}
    </Fly>
  )
}

/** Neon over wet cobblestones. Pink is the city, cyan is the machine: everything AI wrote is cyan. */
export const nightMarket: PhoneTheme = {
  Scene: () => <Street />,
  Band: () => <Street strip />,

  Brand: () => (
    <view
      className={cx(
        'rounded-lg border-2 border-accent px-2.5 py-1.5',
        useMode() === 'dark' && 'neon-box',
      )}
      accessibility-element={true}
      accessibility-label="Flugpost"
    >
      <text
        className={useMode() === 'dark' ? 'neon-text' : 'text-accent'}
        style={{ fontFamily: 'night-market-sign', fontSize: '15px', letterSpacing: '0.6px' }}
      >
        フルークポスト
      </text>
    </view>
  ),

  pick(home, take) {
    const alert = take(home.alerts, 1)
    const lead = take([...(home.lead ? [home.lead] : []), ...home.latest], 1)
    return {
      alert,
      lead,
      stalls: take([...home.features, ...home.latest], 3),
      board: take(home.latest, 5),
    }
  },

  Front: ({ home, picks: { alert = [], lead = [], stalls = [], board = [] } }) => (
    <view className="flex flex-col gap-3.5 px-3.5 pb-4">
      {lead.map((article) => (
        <Lead
          key={article.id}
          article={article}
          meta={<StoryMeta article={article} home={home} className="text-white" />}
        />
      ))}
      {alert.map((article) => (
        <StoryTap key={article.id} article={article}>
          <view
            className="flex flex-col gap-2 bg-alert-fill px-5 pt-3.5 pb-5"
            style={{ clipPath: shape(20) }}
          >
            <text className="font-strong text-on-alert-fill text-xs">
              {`${t('Alert')}\u00A0\u00A0 ${home.outletOf(article) ?? ''}`}
            </text>
            <text
              className="font-head text-on-alert-fill text-xl leading-head tracking-head"
              text-maxline="4"
            >
              {titleOf(article)}
            </text>
          </view>
        </StoryTap>
      ))}
      {stalls.map((article) => (
        <StoryTap key={article.id} article={article}>
          <Cut cut={16} className="flex flex-row" style={{ minHeight: '6.2rem' }}>
            {article.imageUrl ? (
              <Photo
                of={article.id}
                src={article.imageUrl}
                style={{ width: '8.4rem', flexShrink: 0 }}
              />
            ) : null}
            <view className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 px-4 py-3">
              <text
                className={cx('text-base leading-tight', article.read ? 'text-muted' : 'text-ink')}
                text-maxline="3"
              >
                {titleOf(article)}
              </text>
              <StoryMeta article={article} home={home} form="apart" />
            </view>
          </Cut>
        </StoryTap>
      ))}
      <Cut cut={20} className="flex flex-col px-5 pt-4 pb-3">
        <text className="pb-3 font-strong text-accent text-sm">{newsLine(home)}</text>
        {board.map((article) => (
          <SmallStory key={article.id} article={article} home={home} round="rounded-none" />
        ))}
      </Cut>
      <Cut cut={20} edge="bg-ai" className="flex flex-col gap-4 px-5 pt-5 pb-6">
        <Briefing home={home} />
        <Counts home={home} />
      </Cut>
      <text className="mt-4 px-1.5 font-head text-2xl text-ink leading-head">{t('Latest')}</text>
    </view>
  ),

  Hero: ({ article }) => <Sign article={article} />,
}
