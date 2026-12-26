import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/newsreader'
import './style.css'
import { langOf } from '@flugpost/app/content'
import { type HomeModel, places, useTrail } from '@flugpost/app/home'
import { clock } from '@flugpost/app/language'
import type { ArticleRow } from '@flugpost/core'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { smooth, useNarrow } from '../../app/platform.ts'
import { navigate } from '../../app/router.ts'
import { HomeTools } from '../../reading/Filters.tsx'
import { Photo } from '../../ui/index.tsx'
import { Hold, Story, storyPath, useBeginning } from '../parts.tsx'
import type { ThemeModule } from '../types.ts'
import { Globe, type Stop } from './Globe.tsx'
import { homeOf, type Place } from './names.ts'
import { placeOf } from './places.ts'

const Scene = () => (
  <div className="scene" aria-hidden="true">
    <div className="deep stars" />
    <div className="horizon" />
  </div>
)

const day = 86_400_000
/** So many places that one can still tell them apart. */
const most = 14

const known = new Map<string, Place | undefined>()
/** Where a story happens. It takes a moment to find out, so it is done once for each title. */
function whereIs(article: ArticleRow): Place | undefined {
  const { title, excerpt, lang } = article
  const key = `${title}\n${excerpt}`
  if (known.has(key)) return known.get(key)
  const guess = langOf(article, 'title')
  const place = placeOf(title, excerpt, guess)
  // The guess knows four languages and takes Italian for Spanish, but the feed says what it is.
  known.set(key, place ?? (lang && lang !== guess ? placeOf(title, excerpt, lang) : undefined))
  return known.get(key)
}

const isNear = (a: Place, b: Place) =>
  Math.abs(a.lat - b.lat) < 1.2 && Math.abs(a.lon - b.lon) < 1.6

/** The stories with a place, and only the first one at each. */
function stopsOf(articles: (ArticleRow | undefined)[]): Stop[] {
  const stops: Stop[] = []
  for (const article of articles) {
    const place = article && whereIs(article)
    if (place && stops.length < most && !stops.some((stop) => isNear(stop.place, place)))
      stops.push({ article, place })
  }
  return stops
}
const storiesOf = (stops: Stop[]) => stops.map(({ article }) => article)

/** Goes from story to story once, and then rests at the first one. Whoever points at something ends it. */
function useTour(deck: RefObject<HTMLElement | null>, stories: (ArticleRow | undefined)[]) {
  const [step, setStep] = useState(0)
  const isOn = step < stories.length && smooth() !== 'instant'
  useEffect(() => {
    if (!isOn) return
    const goOn = () => {
      // It waits while nobody sees it.
      const end = deck.current?.getBoundingClientRect().bottom ?? 0
      if (!document.hidden && end > innerHeight / 2) setStep((step) => step + 1)
    }
    const timer = setInterval(goOn, 6500)
    return () => clearInterval(timer)
  }, [deck, isOn])
  return {
    story: isOn ? stories[step] : undefined,
    begin: () => setStep(0),
    end: () => setStep(Number.POSITIVE_INFINITY),
  }
}

/** The photo of the story that the globe has turned to. The headline of the top story stands beside it already. */
function Card({
  article,
  home,
  isLead,
}: {
  article: ArticleRow
  home: HomeModel
  isLead: boolean
}) {
  const photos = useTrail(article.imageUrl ? article : undefined)
  if (isLead && !article.imageUrl) return null
  return (
    <a className="globe-card" href={storyPath(article)} tabIndex={-1}>
      {photos.map(({ id, imageUrl }) => (
        <Photo key={id} src={imageUrl} eager />
      ))}
      {!isLead && (
        <span className="globe-title" key={article.id}>
          <span className="line-clamp-3" lang={langOf(article, 'title')} dir="auto">
            {article.title}
          </span>
          <small>
            {home.namesOf(article).outlet}, {clock(article.publishedAt)}
          </small>
        </span>
      )}
    </a>
  )
}

const open = ({ id }: ArticleRow) => navigate({ view: 'home', article: id })

/** The first screen. What the globe shows changes often, and the lists below have nothing to do with that. */
function Deck({
  home,
  lead,
  wires,
}: {
  home: HomeModel
  lead: ArticleRow | undefined
  wires: ArticleRow[]
}) {
  const deck = useRef<HTMLDivElement>(null)
  const [pointed, setPointed] = useState<ArticleRow>()
  const [from] = useState(homeOf)
  const recent = home.latest.filter(({ publishedAt }) => Date.now() - publishedAt < day)
  const tour = useTour(deck, [lead, ...storiesOf(stopsOf([...wires, ...recent])).slice(0, 4)])
  useBeginning(home, () => {
    setPointed(undefined)
    tour.begin()
  })
  const point = (article: ArticleRow | undefined) => {
    if (article) tour.end()
    setPointed(article)
  }
  const isNarrow = useNarrow()
  const at = useMemo<[number, number]>(() => (isNarrow ? [-0.2, 0.3] : [-0.16, 0.28]), [isNarrow])
  const chosen = pointed ?? tour.story ?? lead
  const stops = stopsOf([chosen, lead, ...wires, ...recent])
  return (
    <div className="deck" ref={deck}>
      <Globe
        stops={stops}
        chosen={chosen && whereIs(chosen) && stops[0]?.place}
        at={at}
        home={from}
        onPoint={(stop, isTap) => {
          // The dots are small for a finger, so it first sees which story it has hit.
          if (isTap && stop && stop.article.id === chosen?.id) open(stop.article)
          else if (isTap || stop) point(stop?.article)
        }}
        onTurn={() => point(chosen)}
      >
        {chosen && <Card article={chosen} home={home} isLead={chosen.id === lead?.id} />}
      </Globe>
      <div
        className="deck-lead"
        onPointerEnter={({ pointerType }) => pointerType === 'mouse' && pointed && point(lead)}
      >
        {lead && <Story article={lead} home={home} look="lead" photo={false} excerpt />}
      </div>
      <div className="wires">
        {wires.map((article) => (
          <div
            key={article.id}
            className="wire"
            data-on={article.id === chosen?.id || undefined}
            onPointerEnter={({ pointerType }) => pointerType === 'mouse' && point(article)}
          >
            <span className="wire-place">{whereIs(article)?.name}</span>
            <Story article={article} home={home} look="wire" />
          </div>
        ))}
      </div>
    </div>
  )
}

function Home({ home }: { home: HomeModel }) {
  const { take, rest, sections } = places(home)
  const [lead] = take([home.lead, ...home.latest], 1)
  const alerts = take(home.alerts, 1)
  const folders = sections()
  // Stories from different places come first, as far as they are good ones.
  const good = stopsOf([...home.features.slice(0, 14), ...home.latest.slice(0, 20)])
  const best = [...storiesOf(good), ...home.features, ...home.latest]
  const wires = [...alerts, ...take(best, 4 - alerts.length)]
  return (
    <div className="home">
      <HomeTools />
      <Deck home={home} lead={lead} wires={wires} />
      <Hold home={home} sections={folders} articles={rest()} />
    </div>
  )
}

const Hero: ThemeModule['Hero'] = ({ article }) => (
  <div className="globe-hero hero-wide">
    <Photo src={article.imageUrl} eager />
  </div>
)

export const theme: ThemeModule = { Scene, Home, Hero }
