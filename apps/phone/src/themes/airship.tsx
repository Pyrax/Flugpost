import { t } from '@flugpost/app/language'
import cityDay from '@flugpost/themes/pictures/airship/day-small.webp'
import cityNight from '@flugpost/themes/pictures/airship/night-small.webp'
import shipDay from '@flugpost/themes/pictures/airship/ship-day.webp'
import shipNight from '@flugpost/themes/pictures/airship/ship-night.webp'
import { useMode } from '../look.ts'
import { cx, Photo } from '../ui/index.tsx'
import { Briefing, Counts, newsLine, StoryMeta, StoryTap, titleOf } from './parts.tsx'
import type { PhoneTheme } from './types.ts'

const City = ({ strip }: { strip?: boolean }) => {
  const night = useMode() === 'dark'
  return (
    <view className="absolute inset-0 overflow-hidden bg-scrim">
      <image
        src={night ? cityNight : cityDay}
        mode="aspectFill"
        className="absolute"
        style={
          strip
            ? { left: '0px', width: '100%', top: '-90px', height: '420px' }
            : { left: '-60%', width: '180%', top: '0px', height: '100%' }
        }
      />
      <view className={cx('absolute inset-0', strip ? '' : 'city-shade')} />
    </view>
  )
}

/** The picture of the airship is 710 wide and 460 high. The board below it hangs at a slight angle. */
const board = {
  left: `${((816.5 - 690) / 710) * 100}%`,
  top: `${((330.5 - 70) / 460) * 100}%`,
  width: `${(403.2 / 710) * 100}%`,
  height: `${(180.5 / 460) * 100}%`,
  transform: 'rotate(-3.3deg)',
  transformOrigin: '0% 0%',
} as const

/** The airship carries the photo of the story on the billboard below it. */
const Airship = ({ photo }: { photo: string | null | undefined }) => {
  const night = useMode() === 'dark'
  return (
    <view className="relative w-full float" style={{ aspectRatio: 710 / 460 }}>
      <image
        src={night ? shipNight : shipDay}
        mode="scaleToFill"
        className="absolute inset-0 h-full w-full"
      />
      <Photo
        src={photo}
        className="absolute"
        style={board}
        instead={
          <view className="absolute flex items-center justify-center" style={board}>
            <text className="font-head text-3xl text-scene">Flugpost</text>
          </view>
        }
      />
    </view>
  )
}

export const airship: PhoneTheme = {
  Scene: () => <City />,
  Band: () => <City strip />,
  Brand: () => <text className="font-head text-2xl text-scene tracking-head">Flugpost</text>,

  pick(home, take) {
    const lead = take([...(home.lead ? [home.lead] : []), ...home.latest], 1)
    const alerts = take(home.alerts, 1)
    return {
      lead,
      cards: [...alerts, ...take([...home.features, ...home.latest], 4 - alerts.length)],
    }
  },

  Front: ({ home, picks: { lead = [], cards = [] } }) => (
    <view className="flex flex-col">
      {lead.map((lead) => (
        <StoryTap key={lead.id} article={lead} className="flex flex-col">
          <view style={{ width: '108%', marginLeft: '-4%', marginTop: '2px' }}>
            <Airship photo={lead.imageUrl} />
          </view>
          <view className="flex flex-col px-5 pt-1">
            <text className="font-strong text-base text-scene-accent">{newsLine(home)}</text>
            <text
              className="mt-2 font-head text-scene tracking-head"
              style={{ fontSize: '2.8rem', lineHeight: '2.75rem' }}
              text-maxline="5"
            >
              {titleOf(lead)}
            </text>
            {lead.excerpt ? (
              <text className="mt-3 mb-2.5 text-base text-scene leading-snug" text-maxline="4">
                {lead.excerpt}
              </text>
            ) : null}
            <StoryMeta article={lead} home={home} className="text-scene" />
          </view>
        </StoryTap>
      ))}
      <view className="mt-6 flex flex-row flex-wrap justify-between px-5 pb-6">
        {cards.map((article) => (
          <StoryTap
            key={article.id}
            article={article}
            className="mb-3 flex flex-col overflow-hidden rounded-ui bg-panel"
            style={{ width: '48.4%' }}
          >
            {article.imageUrl ? (
              <Photo src={article.imageUrl} className="w-full" style={{ aspectRatio: 1.7 }} />
            ) : null}
            <view className="flex flex-col gap-1.5 px-3 pt-2.5 pb-3.5">
              <text
                className={cx(
                  'font-head text-xl leading-head tracking-head',
                  article.read ? 'text-muted' : 'text-ink',
                )}
                text-maxline="5"
              >
                {titleOf(article)}
              </text>
              <StoryMeta article={article} home={home} />
            </view>
          </StoryTap>
        ))}
      </view>
      <view className="flex flex-col gap-5 bg-panel px-5 pt-7 pb-3">
        <Briefing home={home} />
        <Counts home={home} />
        <text className="mt-3 font-head text-3xl text-ink leading-head">{t('Latest')}</text>
      </view>
    </view>
  ),

  Hero: ({ article }) => (
    <view className="relative overflow-hidden" style={{ height: '64vw' }}>
      <City strip />
      <view className="absolute" style={{ width: '148%', left: '-37%', top: '-24vw' }}>
        <Airship photo={article.imageUrl} />
      </view>
    </view>
  ),
}
