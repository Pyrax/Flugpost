import '@fontsource-variable/jura'
import '@fontsource/michroma/latin-400.css'
import './style.css'
import { langOf } from '@flugpost/app/content'
import { type HomeModel, outletCount, places, useTrail } from '@flugpost/app/home'
import { clock, plural, t } from '@flugpost/app/language'
import type { ArticleRow } from '@flugpost/core'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { navigate } from '../../app/router.ts'
import { HomeTools } from '../../reading/Filters.tsx'
import { Button, Photo } from '../../ui/index.tsx'
import { Hold, Story, storyPath, useBeginning, useCompare } from '../parts.tsx'
import type { ThemeModule } from '../types.ts'

const Scene = () => <div className="scene" aria-hidden="true" />

const hour = 3_600_000
const day = 24 * hour

/** The ring is a clock of 24 hours. Now is on the right, next to the headlines, and the past runs clockwise from there. */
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

const Ring = ({
  now,
  since,
  articles,
  active,
  onPoint,
}: {
  now: number
  since: number | null | undefined
  articles: ArticleRow[]
  active: string | undefined
  onPoint: (article: ArticleRow | undefined) => void
}) => {
  const ticks = useMemo(() => {
    const list: { path: string; label?: string; at: readonly [number, number] }[] = []
    const first = Math.floor(now / (hour / 2)) * (hour / 2)
    for (let time = first; time > now - day; time -= hour / 2) {
      const angle = angleOf(time, now)
      const hours = new Date(time).getHours()
      const full = new Date(time).getMinutes() === 0
      const big = full && hours % 6 === 0
      const [x1, y1] = point(angle, 470)
      const [x2, y2] = point(angle, big ? 489 : full ? 480 : 475)
      list.push({
        path: `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`,
        label: big ? String(hours).padStart(2, '0') : undefined,
        at: point(angle, 513),
      })
    }
    return list
  }, [now])
  return (
    <svg className="dial" viewBox="-24 -24 1048 1048" aria-hidden="true">
      <circle className="dial-rim" cx="500" cy="500" r="470" />
      {ticks.map(({ path, label, at }) => (
        <g key={path}>
          <path className="dial-tick" d={path} />
          {label && (
            <text className="dial-hour" x={at[0]} y={at[1] + 8} textAnchor="middle">
              {label}
            </text>
          )}
        </g>
      ))}
      <path className="dial-day" d={arc(start, start + 352, 436)} />
      {since && (
        <path
          className="dial-since"
          d={arc(start, Math.max(start + 1, angleOf(since, now)), 436)}
        />
      )}
      {articles.map((article) => {
        const [x, y] = point(angleOf(article.publishedAt, now), 436)
        return (
          <a
            key={article.id}
            href={storyPath(article)}
            tabIndex={-1}
            className="dial-dot"
            data-read={article.read}
            data-active={article.id === active || undefined}
            onPointerEnter={({ pointerType }) => pointerType === 'mouse' && onPoint(article)}
            onPointerLeave={({ pointerType }) => pointerType === 'mouse' && onPoint(undefined)}
            onClick={(event) => {
              // The dots are small for a finger, so it first sees which story it has hit.
              if (article.id === active || matchMedia('(hover: hover)').matches) return
              event.preventDefault()
              onPoint(article)
            }}
          >
            <circle className="dial-hit" cx={x} cy={y} r="20" />
            <circle className="dial-mark" cx={x} cy={y} r={article.id === active ? 11 : 7} />
          </a>
        )
      })}
    </svg>
  )
}

/** Thin lines from the newest dots on the ring to their headlines. */
function useLines(times: number[], now: number) {
  const box = useRef<HTMLDivElement>(null)
  const [lines, setLines] = useState<string[]>([])
  const key = times.join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the times are in the key
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => {
      const from = element.getBoundingClientRect()
      const ring = element.querySelector('.dial')?.getBoundingClientRect()
      const rows = [...element.querySelectorAll('.orbit .story-small')]
      if (!ring || rows.length === 0) return setLines([])
      const scale = ring.width / 1048
      setLines(
        rows.map((row, index) => {
          const at = row.getBoundingClientRect()
          const [px, py] = point(angleOf(times[index] ?? now, now), 436)
          const x = ring.left - from.left + (px + 24) * scale
          const y = ring.top - from.top + (py + 24) * scale
          const endX = at.left - from.left - 18
          const endY = at.top - from.top + Math.min(at.height / 2, 34)
          const bend = Math.max(x + 14, endX - 52)
          return `M${x.toFixed(1)} ${y.toFixed(1)}L${bend.toFixed(1)} ${endY.toFixed(1)}H${endX.toFixed(1)}`
        }),
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    void document.fonts.ready.then(measure)
    return () => observer.disconnect()
  }, [key, now])
  return { box, lines }
}

function Home({ home }: { home: HomeModel }) {
  const [now, setNow] = useState(Date.now)
  const [pointed, setPointed] = useState<ArticleRow>()
  useBeginning(home, () => setPointed(undefined))
  useEffect(() => {
    // The clock stands still behind an article and while the phone shows something else, such as at night.
    const goOn = () => setNow((now) => (Date.now() - now < 30_000 ? now : Date.now()))
    goOn()
    const timer = setInterval(goOn, 60_000)
    document.addEventListener('visibilitychange', goOn)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', goOn)
    }
  }, [])
  const { take, rest, sections } = places(home)
  const [lead] = take([home.lead, ...home.latest], 1)
  const folders = sections()
  const orbit = take(home.latest, 4)
  const today = home.latest.filter(({ publishedAt }) => now - publishedAt < day).slice(0, 60)
  const { box, lines } = useLines(
    orbit.map(({ publishedAt }) => publishedAt),
    now,
  )
  const seen = pointed?.imageUrl ? pointed : lead
  const chosen = pointed ?? lead
  const photos = useTrail(seen)
  const outlets = lead ? outletCount(lead) : 0
  const compare = useCompare()
  return (
    <div className="home">
      <HomeTools />
      <div className="deck" ref={box}>
        <svg className="lines" aria-hidden="true">
          {lines.map((path) => (
            <path key={path} d={path} />
          ))}
        </svg>
        <div className="window">
          {/* biome-ignore lint/a11y/useAnchorContent: the headline beside it is the same link */}
          <a
            className="window-glass window-frame"
            href={chosen ? storyPath(chosen) : undefined}
            tabIndex={-1}
            aria-hidden="true"
          >
            {seen?.imageUrl
              ? photos.map(({ id, imageUrl }) => (
                  <Photo key={id} src={imageUrl} className="deep" eager />
                ))
              : !pointed && <span className="window-now">{clock(now)}</span>}
            {pointed && (
              <span className="window-title">
                <span className="outside line-clamp-4" lang={langOf(pointed, 'title')} dir="auto">
                  {pointed.title}
                </span>
                <small className="flex min-w-0 max-w-full gap-1 whitespace-nowrap">
                  <span className="truncate" dir="auto">
                    {home.namesOf(pointed).outlet},
                  </span>
                  {clock(pointed.publishedAt)}
                </small>
              </span>
            )}
          </a>
          <Ring
            now={now}
            since={home.since}
            articles={today}
            active={chosen?.id}
            onPoint={setPointed}
          />
        </div>
        <div className="orbit">
          {lead && (
            <>
              <Story article={lead} home={home} look="lead" photo={false} excerpt />
              <div className="mt-5 mb-7 flex flex-wrap gap-2.5">
                <Button
                  look="solid"
                  onClick={() => navigate({ view: 'home', article: lead.id })}
                  className="!px-6"
                >
                  {t('Read')}
                </Button>
                {outlets > 1 && (
                  <Button onClick={() => compare(lead)}>
                    {plural(outlets, 'Compare {n} outlet', 'Compare {n} outlets')}
                  </Button>
                )}
              </div>
            </>
          )}
          {orbit.map((article) => (
            <div
              key={article.id}
              onPointerEnter={({ pointerType }) =>
                pointerType === 'mouse' && article.imageUrl && setPointed(article)
              }
              onPointerLeave={({ pointerType }) => pointerType === 'mouse' && setPointed(undefined)}
            >
              <Story article={article} home={home} look="small" />
            </div>
          ))}
        </div>
      </div>
      <Hold home={home} sections={folders} articles={rest()} />
    </div>
  )
}

const Hero: ThemeModule['Hero'] = ({ article }) => (
  <div className="porthole">
    <Photo src={article.imageUrl} eager />
  </div>
)

export const theme: ThemeModule = { Scene, Home, Hero }
