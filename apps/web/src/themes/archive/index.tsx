import '@fontsource/encode-sans-expanded/latin-400.css'
import '@fontsource/encode-sans-expanded/latin-500.css'
import '@fontsource/encode-sans-expanded/latin-600.css'
import '@fontsource/encode-sans-expanded/latin-ext-400.css'
import '@fontsource/encode-sans-expanded/latin-ext-500.css'
import '@fontsource/encode-sans-expanded/latin-ext-600.css'
import '@fontsource-variable/hanken-grotesk'
import './style.css'
import { langOf, wordsBelow } from '@flugpost/app/content'
import { prepareArticles, useArticles, useClient } from '@flugpost/app/data'
import { type HomeModel, homeInput, places } from '@flugpost/app/home'
import { language, shortTime, t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import type { ArticleRow } from '@flugpost/core'
import { useEffect, useRef, useState } from 'react'
import { HomeTools } from '../../reading/Filters.tsx'
import { Meta } from '../../reading/Row.tsx'
import { Photo } from '../../ui/index.tsx'
import { useReadingOrder } from '../../views/Home.tsx'
import { Hold, Story, storyPath, useBeginning } from '../parts.tsx'
import type { ThemeModule } from '../types.ts'

/** The photos on the walls. The hall stays the same while someone moves through the app. */
const walls = store<string[]>([])
/** How far someone has walked into the hall: 0 is now, 1 is the far end. */
const walked = store(0)

const bays = 10

/**
 * The hall is made of flat pictures in a 3D space of CSS. The nearest bay holds the newest photos.
 * Photos further back sink into the haze.
 */
const Scene: ThemeModule['Scene'] = ({ view, reading }) => {
  const photos = walls.use()
  const hall = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const move = () => hall.current?.style.setProperty('--walk', walked.get().toFixed(3))
    move()
    return walked.subscribe(move)
  }, [])
  const calm = view !== 'home' || reading
  return (
    <div className="scene" aria-hidden="true" data-calm={calm}>
      <div className="hall-light">
        <div className="hall" ref={hall}>
          <div className="hall-room">
            {Array.from({ length: bays }, (_, bay) => {
              const at = (side: number, row: number) =>
                photos.length > 0
                  ? photos[(bay * 4 + side * 2 + row + 1) % photos.length]
                  : undefined
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: bays never change their place
                <div key={bay} className="bay" style={{ '--bay': bay } as React.CSSProperties}>
                  {[0, 1].map((side) => (
                    <div key={side} className={side ? 'wall wall-right' : 'wall wall-left'}>
                      {[0, 1].map((row) => (
                        <span key={row} className="frame">
                          <Photo src={at(side, row)} />
                        </span>
                      ))}
                      {bay < 6 && (
                        <span className="frame mirror">
                          <Photo src={at(side, 1)} />
                        </span>
                      )}
                    </div>
                  ))}
                  <div className="lamp" />
                  <div className="lamp shine" />
                </div>
              )
            })}
          </div>
          <div className="hall-end" />
        </div>
      </div>
    </div>
  )
}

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

/** The time at a place of the bar, the way back from `placeOf`. */
function timeOf(place: number, now: number): number {
  const at = Math.min(steps.length - 2, Math.floor(place * (steps.length - 1)))
  const [from] = steps[at] as (typeof steps)[number]
  const [to] = steps[at + 1] as (typeof steps)[number]
  return now - (from + (to - from) * (place * (steps.length - 1) - at)) * hour
}

/** Walks through the articles by time: drag it, click a mark or use the arrow keys. */
function TimeBar({ home, travel }: { home: HomeModel; travel: ReturnType<typeof useTravel> }) {
  const now = Date.now()
  const { latest: list, since } = home
  const { list: here, at, isPast } = travel
  const current = here[at]
  const go = (place: number) => {
    const time = timeOf(place, now)
    // With many feeds, the page holds only the last few hours.
    if (home.hasMore && time < (list.at(-1)?.publishedAt ?? 0)) return void travel.leap(time)
    let best = 0
    for (let index = 0; index < list.length; index++)
      if (
        Math.abs(placeOf(list[index]?.publishedAt ?? 0, now) - place) <
        Math.abs(placeOf(list[best]?.publishedAt ?? 0, now) - place)
      )
        best = index
    travel.move(best)
  }
  const place = current && (at > 0 || isPast) ? placeOf(current.publishedAt, now) : 0
  useEffect(() => {
    walked.set(place)
  }, [place])
  const held = useRef({ x: 0, y: 0, isDragging: false })
  const drag = (event: React.MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    go(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)))
  }
  return (
    <div className="timebar">
      <div
        className="timebar-line"
        role="slider"
        tabIndex={0}
        aria-label={t('Go back in time')}
        aria-valuemin={0}
        aria-valuemax={list.length - 1}
        aria-valuenow={isPast ? list.length - 1 : at}
        aria-valuetext={current ? `${shortTime(current.publishedAt)}, ${current.title}` : undefined}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          // A finger may only want to scroll the page from here.
          const isMouse = event.pointerType === 'mouse'
          held.current = { x: event.clientX, y: event.clientY, isDragging: isMouse }
          if (isMouse) drag(event)
        }}
        onPointerMove={(event) => {
          const { x, y } = held.current
          if (Math.abs(event.clientX - x) > Math.abs(event.clientY - y))
            held.current.isDragging = true
          if (event.buttons === 1 && held.current.isDragging) drag(event)
        }}
        onClick={drag}
        onKeyDown={(event) => {
          const act = {
            ArrowRight: () => travel.step(1),
            ArrowLeft: () => travel.step(-1),
            Home: () => go(0),
            End: () => go(1),
          }[event.key]
          if (!act) return
          event.preventDefault()
          event.stopPropagation()
          act()
        }}
      >
        {since && (
          <span className="timebar-new" style={{ width: `${placeOf(since, now) * 100}%` }} />
        )}
        {list.map(({ id, publishedAt, read }) => (
          <i key={id} data-read={read} style={{ left: `${placeOf(publishedAt, now) * 100}%` }} />
        ))}
        <b style={{ left: `${place * 100}%` }} />
      </div>
      <div className="timebar-marks">
        {steps.map(([hours, name], index) => (
          <button
            key={hours}
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => go(index / (steps.length - 1))}
          >
            {name()}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Where the time bar stands. At 0 the page shows the top story, further back the story of that time. */
function useTravel(home: HomeModel) {
  const { latest } = home
  const client = useClient()
  // `until` leads further back than the page reaches, to a list that begins at that time.
  const [place, setPlace] = useState<{ at: number; id?: string; until?: number }>({ at: 0 })
  const [isNew, setNew] = useState(false)
  const [tall, setTall] = useState(0)
  const front = useRef<HTMLDivElement>(null)
  const last = useRef(0)
  const wanted = useRef<number>(undefined)
  const { until } = place
  const { data } = useArticles({ ...homeInput, until }, until !== undefined, () => true)
  const past = until === undefined ? undefined : data?.pages.flatMap(({ articles }) => articles)
  // Where something was muted or removed, another story stands there now.
  const isStill = past ? place.at < past.length : latest[place.at]?.id === place.id
  const list = (isStill && past) || latest
  const at = isStill ? place.at : 0
  const isPast = list !== latest

  const show = (next: number, until?: number) => {
    // Whoever drags the bar sees one story after another. A fade that starts again each time would flicker.
    setNew(Date.now() - last.current > 400)
    last.current = Date.now()
    // Below a story the bar stays under the finger, also when the next one is shorter.
    setTall(Math.max(tall, front.current?.offsetHeight ?? 0))
    setPlace({ at: next, id: latest[next]?.id, until })
  }
  const move = (next: number) => {
    wanted.current = undefined
    if (next !== at || isPast) show(next)
  }
  /** Loads the articles of a time. While someone drags the bar, only the last place counts. */
  const leap = async (time: number) => {
    const isBusy = wanted.current !== undefined
    wanted.current = Math.floor(time)
    if (isBusy) return
    while (wanted.current !== undefined) {
      const since: number = wanted.current
      // The oldest article after this time, so the far end of the bar leads to the oldest one of all.
      const next = { ...homeInput, order: 'oldest', since, limit: 1 } as const
      const answer = await client.call('articles.list', next).catch(() => undefined)
      const until = answer?.articles[0]?.publishedAt
      if (until) await prepareArticles(client, { ...homeInput, until }, true)
      if (wanted.current === undefined) return
      if (until) show(0, until)
      if (wanted.current === since) wanted.current = undefined
    }
  }
  const step = (by: 1 | -1) => {
    const next = at + by
    if (isPast && next < 0) move(latest.length - 1)
    else if (next >= 0 && next < list.length) show(next, until)
  }
  useBeginning(home, () => {
    wanted.current = undefined
    setPlace({ at: 0 })
    setTall(0)
  })
  // For whoever comes back to Home the story is there already, so it arrives only once.
  return { list, at, isPast, move, leap, step, front, isNew, settle: () => setNew(false), tall }
}

function Home({ home }: { home: HomeModel }) {
  const { latest, lead: top } = home
  const travel = useTravel(home)
  useReadingOrder(home.ids)
  const { front: place, isNew, settle, tall } = travel
  const isNow = travel.at === 0 && !travel.isPast
  const { take, rest, sections } = places(home)
  const photos = [...new Set(home.features.flatMap(({ imageUrl }) => imageUrl ?? []))].slice(0, 16)
  const key = photos.join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the photos are in the key
  useEffect(() => {
    if (photos.length > 0) walls.set(photos)
  }, [key])
  useEffect(() => () => walked.set(0), [])

  // The folders do not change while someone goes back in time.
  const [first] = take([top, ...latest], 1)
  const folders = sections()
  const front: ArticleRow | undefined = isNow ? first : travel.list[travel.at]
  const list = isNow ? take(latest, 7) : travel.list.slice(travel.at + 1, travel.at + 8)
  return (
    <div className="home">
      <HomeTools />
      <div className="deck">
        <div
          ref={place}
          className="front"
          style={{ '--tall': `${tall}px` } as React.CSSProperties}
          // The story stands in the middle beside the list, and is the first one to read all the same.
          data-id={front?.id}
        >
          {front && (
            <a
              key={front.id}
              href={storyPath(front)}
              className="story story-lead"
              data-id={front.id}
              data-read={front.read}
              data-plain={!front.imageUrl}
              data-new={isNew}
              lang={langOf(front, 'title')}
              onAnimationEnd={settle}
            >
              {front.imageUrl && (
                <span className="front-photo">
                  <Photo src={front.imageUrl} eager />
                </span>
              )}
              <span className="story-title" dir="auto">
                {front.title}
              </span>
              {front.read && (
                <span className="sr-only" lang={language}>
                  {t('Already read')}
                </span>
              )}
              {wordsBelow(front) && (
                <span className="story-excerpt" lang={langOf(front, 'excerpt')} dir="auto">
                  {wordsBelow(front)}
                </span>
              )}
              <Meta article={front} outlet={home.outletOf(front)} alert={home.isAlert(front)} />
            </a>
          )}
        </div>
        <section className="shelf" aria-label={t('Latest')}>
          {list.map((article) => (
            <div
              key={article.id}
              className="shelf-row"
              data-fresh={home.isNew(article) && !article.read}
            >
              <time dateTime={new Date(article.publishedAt).toISOString()}>
                {shortTime(article.publishedAt)}
              </time>
              <Story article={article} home={home} look="line" photo={false} time={false} />
            </div>
          ))}
        </section>
        <TimeBar home={home} travel={travel} />
      </div>
      <Hold home={home} sections={folders} articles={isNow ? rest() : home.list} />
    </div>
  )
}

const Hero: ThemeModule['Hero'] = ({ article }) => (
  <div className="exhibit">
    <Photo src={article.imageUrl} eager />
    <span className="exhibit-floor" aria-hidden="true">
      <Photo src={article.imageUrl} eager />
    </span>
  </div>
)

export const theme: ThemeModule = { Scene, Home, Hero }
