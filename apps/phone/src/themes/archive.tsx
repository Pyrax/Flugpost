import type { HomeModel } from '@flugpost/app/home'
import { shortTime, t } from '@flugpost/app/language'
import hallDark from '@flugpost/themes/pictures/archive/hall-dark.webp'
import hallLight from '@flugpost/themes/pictures/archive/hall-light.webp'
import { useMemo, useState } from 'react'
import { useMode } from '../look.ts'
import { Fly } from '../ui/flight.tsx'
import { cx, Photo } from '../ui/index.tsx'
import { Briefing, Counts, newsLine, StoryMeta, StoryTap, titleOf } from './parts.tsx'
import type { PhoneTheme, Picks } from './types.ts'

const Hall = () => (
  <image
    src={useMode() === 'dark' ? hallDark : hallLight}
    mode="aspectFill"
    className="absolute top-0 left-0 w-full"
    style={{ aspectRatio: 824 / 1010 }}
  />
)

const hour = 3_600_000
/** The marks of the time bar, from now into the past. Each step reaches further back than the one before. */
const steps: [number, () => string][] = [
  [0, () => t('Now')],
  [6, () => t('6 hours')],
  [12, () => t('12 hours')],
  [24, () => t('1 day')],
  [48, () => t('2 days')],
  [168, () => t('1 week')],
  [720, () => t('1 month')],
]

function placeOf(time: number, now: number): number {
  const age = Math.max(0, now - time) / hour
  const next = steps.findIndex(([hours]) => hours >= age)
  if (next < 0) return 1
  if (next === 0) return 0
  const [from] = steps[next - 1] as (typeof steps)[number]
  const [to] = steps[next] as (typeof steps)[number]
  return (next - 1 + (age - from) / (to - from)) / (steps.length - 1)
}

interface Touch {
  detail: { x: number }
}

/** Walks back through the articles by time. Drag it, or tap where you want to go. */
function TimeBar({
  home,
  at,
  onMove,
}: {
  home: HomeModel
  at: number
  onMove: (index: number) => void
}) {
  const [now] = useState(Date.now)
  const list = home.latest
  const since = home.counts?.since
  const places = useMemo(
    () => list.map(({ publishedAt }) => placeOf(publishedAt, now)),
    [list, now],
  )
  const go = (event: Touch) =>
    lynx
      .createSelectorQuery()
      .select('#timebar')
      .invoke({
        method: 'boundingClientRect',
        success: ({ left, width }: { left: number; width: number }) => {
          const place = Math.min(1, Math.max(0, (event.detail.x - left) / width))
          let best = 0
          for (let index = 1; index < places.length; index++)
            if (Math.abs((places[index] ?? 0) - place) < Math.abs((places[best] ?? 0) - place))
              best = index
          onMove(place < 0.015 ? 0 : best)
        },
      })
      .exec()
  const place = at > 0 ? (places[at] ?? 0) : 0
  return (
    <view
      className="flex flex-col py-3"
      bindtap={(event) => go(event as unknown as Touch)}
      bindtouchmove={(event) => go(event as unknown as Touch)}
      consume-slide-event={[
        [-50, 50],
        [130, 180],
        [-180, -130],
      ]}
      accessibility-label={t('Go back in time')}
    >
      <view id="timebar" className="relative" style={{ height: '28px' }}>
        <view
          className="absolute right-0 left-0 bg-scene-edge"
          style={{ top: '13px', height: '3px' }}
        />
        {since ? (
          <view
            className="absolute left-0 bg-scene-accent"
            style={{ top: '12px', height: '5px', width: `${placeOf(since, now) * 100}%` }}
          />
        ) : null}
        {list.map(({ id, read }, index) => (
          <view
            key={id}
            className="absolute bg-scene"
            style={{
              left: `${(places[index] ?? 0) * 100}%`,
              top: '7px',
              width: '1.5px',
              height: '15px',
              opacity: read ? 0.25 : 0.62,
            }}
          />
        ))}
        <view
          className="absolute rounded-sm bg-scene"
          style={{ left: `${place * 97.6}%`, top: '3px', width: '9px', height: '22px' }}
        />
      </view>
      <view className="mt-1 flex flex-row justify-between">
        {steps
          .filter((_, index) => index % 2 === 0)
          .map(([hours, name], index) => (
            <text
              key={String(hours)}
              className={cx(
                'font-strong text-xs',
                index === 0 && at === 0 ? 'text-scene-accent' : 'text-scene-muted',
              )}
            >
              {name()}
            </text>
          ))}
      </view>
    </view>
  )
}

function Front({ home, picks }: { home: HomeModel; picks: Picks }) {
  // Where the time bar stands. At 0 the page shows the top story, further back the story of that time.
  const [at, setAt] = useState(0)
  const front = at === 0 ? picks.lead?.[0] : home.latest[at]
  const shelf = at === 0 ? (picks.shelf ?? []) : home.latest.slice(at + 1, at + 7)
  return (
    <view className="flex flex-col">
      {front ? (
        <StoryTap article={front} className="flex flex-col items-center">
          {front.imageUrl ? (
            // The photo hangs in the hall, and the polished floor mirrors it.
            <view className="flex flex-col" style={{ width: '82%', marginTop: '14px' }}>
              <Photo
                key={front.id}
                of={front.id}
                src={front.imageUrl}
                className="arrive exhibit w-full"
                style={{ aspectRatio: 1.5 }}
              />
              <view className="overflow-hidden" style={{ height: '30px', opacity: 0.32 }}>
                <Photo
                  src={front.imageUrl}
                  className="w-full"
                  style={{ aspectRatio: 1.5, transform: 'scaleY(-1)' }}
                />
                <view className="absolute inset-0 floor-shade" />
              </view>
            </view>
          ) : (
            <view style={{ height: '56px' }} />
          )}
          <view
            className={cx(
              'flex w-full flex-col px-5 pt-3',
              // Without its own photo, the text would stand on the ones at the walls.
              front.imageUrl ? 'hall-edge' : 'hall-ground pb-3',
            )}
          >
            <text
              className="font-head text-3xl text-scene leading-head tracking-head"
              text-maxline="5"
            >
              {titleOf(front)}
            </text>
            {front.excerpt ? (
              <text className="mt-2 mb-2 text-base text-scene leading-snug" text-maxline="2">
                {front.excerpt}
              </text>
            ) : null}
            <StoryMeta article={front} home={home} className="text-scene" />
          </view>
        </StoryTap>
      ) : null}
      <view className="hall-ground px-5 pt-3">
        <TimeBar home={home} at={at} onMove={setAt} />
      </view>
      <view className="hall-ground flex flex-col px-5 pt-2 pb-6">
        {shelf.map((article) => (
          <StoryTap
            key={article.id}
            article={article}
            className="flex flex-row border-line border-t py-3"
          >
            <text
              className={cx(
                'text-sm leading-snug',
                home.isFresh(article) ? 'font-strong text-scene-accent' : 'text-scene-muted',
              )}
              style={{ width: '4.4rem', flexShrink: 0 }}
            >
              {shortTime(article.publishedAt)}
            </text>
            <view className="flex min-w-0 flex-1 flex-col gap-1">
              <text
                className={cx(
                  'text-base leading-tight',
                  article.read ? 'text-scene-muted' : 'font-strong text-scene',
                )}
                text-maxline="3"
              >
                {titleOf(article)}
              </text>
              <StoryMeta article={article} home={home} time={false} form="apart" />
            </view>
          </StoryTap>
        ))}
      </view>
      <view className="flex flex-col gap-4 bg-panel px-5 pt-7 pb-2">
        <text className="font-head text-2xl text-ink leading-head tracking-head">
          {newsLine(home)}
        </text>
        <Briefing home={home} />
        <Counts home={home} />
        <text className="mt-5 font-head text-2xl text-ink leading-head tracking-head">
          {t('Latest')}
        </text>
      </view>
    </view>
  )
}

/** An endless hall. The walls carry photos, and walking on means going back in time. */
export const archive: PhoneTheme = {
  Scene: () => (
    <view className="absolute inset-0 overflow-hidden bg-hall">
      <Hall />
      <view className="hall-shade absolute top-0 right-0 left-0" style={{ height: '150px' }} />
    </view>
  ),
  Band: () => (
    <view className="absolute inset-0 overflow-hidden bg-hall">
      <view className="absolute inset-0" style={{ opacity: 0.5 }}>
        <Hall />
      </view>
    </view>
  ),
  Brand: () => <text className="font-head text-scene text-xl tracking-head">Flugpost</text>,
  pick(home, take) {
    const lead = take([...(home.lead ? [home.lead] : []), ...home.latest], 1)
    return { lead, shelf: take(home.latest, 6) }
  },
  Front,
  Hero: ({ article }) => (
    <view className="flex flex-col">
      {/* It leaves the wall and comes towards the reader. */}
      <Fly className="exhibit w-full" style={{ aspectRatio: 1.6 }} ms={480}>
        {(onReady) => <Photo src={article.imageUrl} onReady={onReady} className="h-full w-full" />}
      </Fly>
    </view>
  ),
}
