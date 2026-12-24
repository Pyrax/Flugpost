import { type HomeModel, outletCount, useTrail } from '@flugpost/app/home'
import { clock, plural, t } from '@flugpost/app/language'
import type { ArticleRow } from '@flugpost/core'
import { useEffect, useMemo, useState } from 'react'
import { fade, useColors, useMode } from '../look.ts'
import { navigate } from '../router.ts'
import { Fly } from '../ui/flight.tsx'
import { Button, Photo, Tap } from '../ui/index.tsx'
import {
  Briefing,
  Counts,
  newsLine,
  SmallStory,
  StoryMeta,
  StoryTap,
  titleOf,
  useCompare,
} from './parts.tsx'
import type { PhoneTheme, Picks } from './types.ts'

const hour = 3_600_000
const day = 24 * hour

/** The ring is a clock of 24 hours. Now is on the right, and the past runs clockwise from there. */
const start = 90
const angleOf = (time: number, now: number) =>
  start + (Math.min(day, Math.max(0, now - time)) / day) * 352
const point = (angle: number, radius: number) => {
  const at = ((angle - 90) * Math.PI) / 180
  return [500 + radius * Math.cos(at), 500 + radius * Math.sin(at)] as const
}
const arc = (from: number, to: number, radius: number) => {
  const [x1, y1] = point(from, radius)
  const [x2, y2] = point(to, radius)
  return `M${x1.toFixed(1)} ${y1.toFixed(1)}A${radius} ${radius} 0 ${to - from > 180 ? 1 : 0} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`
}

/** Lines and dots of the ring as one picture of 1000 by 1000. */
function useDial(now: number, since: number | null | undefined, articles: ArticleRow[]) {
  const { ink, muted, accent, bg } = useColors()
  return useMemo(() => {
    const ticks: string[] = []
    const hours: { text: string; x: number; y: number }[] = []
    for (let time = Math.floor(now / (hour / 2)) * (hour / 2); time > now - day; time -= hour / 2) {
      const angle = angleOf(time, now)
      const date = new Date(time)
      const full = date.getMinutes() === 0
      const big = full && date.getHours() % 6 === 0
      const [x1, y1] = point(angle, 452)
      const [x2, y2] = point(angle, big ? 472 : full ? 463 : 458)
      ticks.push(`M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`)
      const [x, y] = point(angle, 494)
      if (big) hours.push({ text: String(date.getHours()).padStart(2, '0'), x, y })
    }
    const dots = articles.map(({ publishedAt, read }) => {
      const [x, y] = point(angleOf(publishedAt, now), 420)
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8" fill="${bg}" stroke="${read ? fade(accent, 0.55) : accent}" stroke-width="5.5"/>`
    })
    const line = (path: string, color: string, width: number) =>
      `<path d="${path}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`
    const picture = [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000">',
      `<circle cx="500" cy="500" r="452" fill="none" stroke="${fade(ink, 0.17)}" stroke-width="2"/>`,
      line(ticks.join(''), fade(ink, 0.42), 2),
      line(arc(start, start + 352, 420), fade(ink, 0.16), 7),
      since ? line(arc(start, Math.max(start + 1, angleOf(since, now)), 420), accent, 7) : '',
      ...dots,
      '</svg>',
    ].join('')
    return { picture, hours, muted }
  }, [now, since, articles, ink, muted, accent, bg])
}

interface Touch {
  detail: { x: number; y: number }
  currentTarget: { id?: string }
}

/** The round window. Drag along the ring to look through the last 24 hours. */
function Window({
  home,
  now,
  seen,
  chosen,
  onChoose,
}: {
  home: HomeModel
  now: number
  seen: ArticleRow | undefined
  chosen: boolean
  onChoose: (article: ArticleRow | undefined) => void
}) {
  const today = useMemo(
    () => home.latest.filter(({ publishedAt }) => now - publishedAt < day).slice(0, 60),
    [home.latest, now],
  )
  const { picture, hours, muted } = useDial(now, home.counts?.since, today)
  const [x, y] = point(angleOf(seen?.publishedAt ?? now, now), 420)
  const isNight = useMode() === 'dark'
  const trail = useTrail(seen)
  const below = seen?.imageUrl && trail.length > 1 ? trail[0] : undefined

  const choose = (event: Touch) => {
    lynx
      .createSelectorQuery()
      .select('#dial')
      .invoke({
        method: 'boundingClientRect',
        success: ({ left, top, width }: { left: number; top: number; width: number }) => {
          const dx = event.detail.x - left - width / 2
          const dy = event.detail.y - top - width / 2
          const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360 - start) % 360
          const time = now - (Math.min(352, angle) / 352) * day
          let best: ArticleRow | undefined
          for (const article of today)
            if (!best || Math.abs(article.publishedAt - time) < Math.abs(best.publishedAt - time))
              best = article
          onChoose(best)
        },
      })
      .exec()
  }

  return (
    <view className="relative w-full" style={{ aspectRatio: 1 }}>
      <view
        id="dial"
        className="absolute inset-0"
        bindtap={(event) => choose(event as unknown as Touch)}
        bindtouchmove={(event) => choose(event as unknown as Touch)}
        consume-slide-event={[
          [-50, 50],
          [130, 180],
          [-180, -130],
        ]}
      >
        <svg content={picture} className="h-full w-full" />
      </view>
      {hours.map(({ text, x, y }) => (
        <text
          key={text}
          className="absolute text-center text-xs"
          style={{
            left: `${x / 10 - 4}%`,
            top: `${y / 10 - 2.4}%`,
            width: '8%',
            color: muted,
            lineHeight: '1.1rem',
          }}
        >
          {text}
        </text>
      ))}
      <Tap
        role="link"
        label={seen ? titleOf(seen) : undefined}
        onTap={() => seen && navigate({ view: 'home', article: seen.id })}
        className="absolute overflow-hidden rounded-full bg-raised"
        style={{
          left: '12%',
          top: '12%',
          width: '76%',
          height: '76%',
          borderWidth: '7px',
          borderStyle: 'solid',
          borderColor: isNight ? '#161D23' : '#F8FAFB',
        }}
      >
        {below ? <Photo key={below.id} src={below.imageUrl} className="absolute inset-0" /> : null}
        <Photo
          key={seen?.id}
          of={seen?.id}
          src={seen?.imageUrl}
          className="appear h-full w-full"
          instead={
            <view className="flex h-full w-full flex-col items-center justify-center gap-1 px-10">
              <text className="font-head text-4xl text-ink">
                {chosen && seen ? clock(seen.publishedAt) : home.news.count}
              </text>
              <text className="text-center text-muted text-sm">
                {chosen && seen ? (home.outletOf(seen) ?? '') : home.news.since}
              </text>
            </view>
          }
        />
        <view className="absolute inset-0 rounded-full glass" />
      </Tap>
      {seen ? (
        <view
          className="absolute rounded-full bg-accent"
          style={{
            left: `${x / 10 - 1.7}%`,
            top: `${y / 10 - 1.7}%`,
            width: '3.4%',
            height: '3.4%',
          }}
        />
      ) : null}
    </view>
  )
}

function Front({ home, picks }: { home: HomeModel; picks: Picks }) {
  const [now, setNow] = useState(Date.now)
  const [chosen, setChosen] = useState<ArticleRow>()
  const compare = useCompare()
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5 * 60_000)
    return () => clearInterval(timer)
  }, [])
  const front = chosen ?? picks.lead?.[0]
  const outlets = front ? outletCount(front) : 0
  return (
    <view className="flex flex-col px-5">
      <view style={{ width: '104%', marginLeft: '-2%' }}>
        <Window home={home} now={now} seen={front} chosen={Boolean(chosen)} onChoose={setChosen} />
      </view>
      {front ? (
        <view className="flex flex-col pt-5" style={{ minHeight: '17rem' }}>
          <text className="font-strong text-scene-accent text-sm">
            {chosen ? clock(chosen.publishedAt) : newsLine(home)}
          </text>
          <StoryTap article={front} className="mt-2.5 flex flex-col">
            <text className="font-head text-3xl text-ink leading-head" text-maxline="5">
              {titleOf(front)}
            </text>
            {front.excerpt ? (
              <text className="mt-2.5 mb-2 text-base text-muted leading-snug" text-maxline="3">
                {front.excerpt}
              </text>
            ) : null}
            <StoryMeta article={front} home={home} />
          </StoryTap>
          <view className="mt-4 flex flex-row flex-wrap gap-2.5">
            <Button
              look="solid"
              small
              onTap={() => navigate({ view: 'home', article: front.id })}
              className="px-6"
            >
              {t('Read')}
            </Button>
            {outlets > 1 ? (
              <Button small onTap={() => compare(front)}>
                {plural(outlets, 'Compare {n} outlet', 'Compare {n} outlets')}
              </Button>
            ) : null}
            {chosen ? (
              <Button small look="quiet" onTap={() => setChosen(undefined)}>
                {t('Now')}
              </Button>
            ) : null}
          </view>
        </view>
      ) : null}
      <view className="mt-6 flex flex-col">
        {picks.orbit?.map((article) => (
          <SmallStory key={article.id} article={article} home={home} round="rounded-lg" reverse />
        ))}
      </view>
      <view className="flex flex-col gap-4 border-line border-t pt-6">
        <Briefing home={home} />
        <Counts home={home} />
        <text className="mt-4 mb-1 font-head text-2xl text-ink leading-head">{t('Latest')}</text>
      </view>
    </view>
  )
}

const Plain = () => <view className="absolute inset-0 bg-bg" />

/** A quiet station: one round window, and around it a ring with the last 24 hours. */
export const station: PhoneTheme = {
  Scene: Plain,
  Band: Plain,
  Brand: () => (
    <text className="text-scene" style={{ fontFamily: 'station-brand', fontSize: '1.05rem' }}>
      Flugpost
    </text>
  ),
  pick(home, take) {
    const lead = take([...(home.lead ? [home.lead] : []), ...home.latest], 1)
    return { lead, orbit: take(home.latest, 4) }
  },
  Front,
  Hero: ({ article }) => (
    <view className="px-4 pt-4">
      {/* It comes out of the round window and docks slowly. */}
      <Fly className="w-full" style={{ aspectRatio: 1.6 }} fit="contain" ms={520}>
        {(onReady) => (
          <Photo
            src={article.imageUrl}
            onReady={onReady}
            className="h-full w-full border-line"
            style={{ borderRadius: '26px', borderWidth: '1px', borderStyle: 'solid' }}
          />
        )}
      </Fly>
    </view>
  ),
}
