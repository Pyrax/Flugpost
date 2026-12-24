import { t } from '@flugpost/app/language'
import day from '@flugpost/themes/pictures/altitude/day.webp'
import night from '@flugpost/themes/pictures/altitude/night.webp'
import { look, useMode } from '../look.ts'
import { Fly } from '../ui/flight.tsx'
import { Photo } from '../ui/index.tsx'
import { Briefing, Counts, SmallStory, StoryMeta, StoryTap, titleOf } from './parts.tsx'
import type { PhoneTheme } from './types.ts'

function Sky({ className, style }: { className: string; style?: Record<string, string> }) {
  const mode = useMode()
  // Other colors come without the picture.
  if (look.use().palette) return null
  return (
    <image
      src={mode === 'dark' ? night : day}
      mode="aspectFill"
      className={className}
      style={style}
    />
  )
}

/** The view from a window seat. The sheet with the news slides over the sky. */
export const altitude: PhoneTheme = {
  Scene: () => (
    <view className="absolute inset-0 overflow-hidden bg-scrim">
      <Sky className="absolute inset-0 h-full w-full" />
      <view className="absolute inset-0 sky-shade" />
    </view>
  ),

  Band: () => (
    <view className="absolute inset-0 overflow-hidden bg-scrim">
      <Sky className="absolute left-0 w-full" style={{ top: '-60px', height: '420px' }} />
      <view className="absolute inset-0 band-shade" />
    </view>
  ),

  Brand: () => <text className="font-strong text-scene text-xl">Flugpost</text>,

  pick(home, take) {
    const alerts = take(home.alerts, 2)
    const best = [...(home.lead ? [home.lead] : []), ...home.features, ...home.latest]
    return { main: take(best, 2), more: [...alerts, ...take(best, 6 - alerts.length)] }
  },

  Front: ({ home, picks: { main = [], more = [] } }) => (
    <view className="flex flex-col">
      <view className="flex flex-col gap-6 px-5 pt-3 pb-9">
        <view className="flex flex-col">
          <text className="text-scene" style={big} accessibility-traits="header">
            {home.news.count}
          </text>
          {home.news.since ? (
            <text className="text-scene" style={big}>
              {home.news.since}
            </text>
          ) : null}
        </view>
        <Briefing home={home} scene />
        <Counts home={home} scene />
      </view>
      <view
        className="flex flex-col bg-panel px-5 pt-5 pb-2"
        style={{ borderTopLeftRadius: '16px', borderTopRightRadius: '16px' }}
      >
        {main.map((article) => (
          <StoryTap key={article.id} article={article} className="flex flex-col pb-6">
            {article.imageUrl ? (
              <Photo
                of={article.id}
                src={article.imageUrl}
                className="mb-3.5 w-full rounded-ui"
                style={{ aspectRatio: 1.45 }}
              />
            ) : null}
            <text
              className="font-head text-2xl text-ink leading-head tracking-head"
              text-maxline="4"
            >
              {titleOf(article)}
            </text>
            {article.excerpt ? (
              <text className="mt-2 mb-2 text-base text-muted leading-snug" text-maxline="3">
                {article.excerpt}
              </text>
            ) : null}
            <StoryMeta article={article} home={home} />
          </StoryTap>
        ))}
        {more.map((article) => (
          <SmallStory key={article.id} article={article} home={home} />
        ))}
        <text className="mt-7 font-head text-2xl text-ink leading-head">{t('Latest')}</text>
      </view>
    </view>
  ),

  Hero: ({ article }) => (
    <Fly className="w-full overflow-hidden" style={{ aspectRatio: 1.6 }}>
      {(onReady) => (
        <Photo src={article.imageUrl} onReady={onReady} className="settle h-full w-full" />
      )}
    </Fly>
  ),
}

const big = {
  fontFamily: 'altitude-light',
  fontSize: '2.75rem',
  lineHeight: '3rem',
  letterSpacing: '-0.03em',
} as const
