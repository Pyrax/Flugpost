import '@fontsource/barlow/latin-400.css'
import '@fontsource/barlow/latin-500.css'
import '@fontsource/barlow/latin-600.css'
import '@fontsource/barlow/latin-ext-400.css'
import '@fontsource/barlow/latin-ext-500.css'
import '@fontsource/barlow/latin-ext-600.css'
import '@fontsource/barlow-condensed/latin-500.css'
import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-ext-500.css'
import '@fontsource/barlow-condensed/latin-ext-600.css'
import './style.css'
import { type HomeModel, places } from '@flugpost/app/home'
import { t } from '@flugpost/app/language'
import dayFar from '@flugpost/themes/pictures/airship/day-far.webp'
import dayFarNarrow from '@flugpost/themes/pictures/airship/day-far-narrow.webp'
import dayMiddle from '@flugpost/themes/pictures/airship/day-middle.webp'
import dayMiddleNarrow from '@flugpost/themes/pictures/airship/day-middle-narrow.webp'
import dayNear from '@flugpost/themes/pictures/airship/day-near.webp'
import dayNearNarrow from '@flugpost/themes/pictures/airship/day-near-narrow.webp'
import nightFar from '@flugpost/themes/pictures/airship/night-far.webp'
import nightFarNarrow from '@flugpost/themes/pictures/airship/night-far-narrow.webp'
import nightMiddle from '@flugpost/themes/pictures/airship/night-middle.webp'
import nightMiddleNarrow from '@flugpost/themes/pictures/airship/night-middle-narrow.webp'
import nightNear from '@flugpost/themes/pictures/airship/night-near.webp'
import nightNearNarrow from '@flugpost/themes/pictures/airship/night-near-narrow.webp'
import shipDay from '@flugpost/themes/pictures/airship/ship-day.webp'
import shipDaySmall from '@flugpost/themes/pictures/airship/ship-day-small.webp'
import shipNight from '@flugpost/themes/pictures/airship/ship-night.webp'
import shipNightSmall from '@flugpost/themes/pictures/airship/ship-night-small.webp'
import { useLayoutEffect, useRef } from 'react'
import { mode } from '../../app/theme.ts'
import { HomeTools } from '../../reading/Filters.tsx'
import { Briefing, Latest, Story, storyPath } from '../parts.tsx'
import { Sections } from '../Sections.tsx'
import type { ThemeModule } from '../types.ts'
import { height, showOnBoard, width } from './board.ts'

/**
 * The city in three layers, from the horizon to the towers in front. The first one has the sky and the ground. Upright
 * phones get the part that they show, which needs much less memory.
 */
const city = {
  light: {
    far: [dayFar, dayFarNarrow],
    middle: [dayMiddle, dayMiddleNarrow],
    near: [dayNear, dayNearNarrow],
  },
  dark: {
    far: [nightFar, nightFarNarrow],
    middle: [nightMiddle, nightMiddleNarrow],
    near: [nightNear, nightNearNarrow],
  },
}

const Scene = () => (
  <div className="scene" aria-hidden="true">
    {Object.entries(city[mode.use()]).map(([layer, [wide, narrow]]) => (
      <picture key={layer}>
        <source media="(max-width: 820px) and (orientation: portrait)" srcSet={narrow} />
        <img className={`deep city-${layer}`} src={wide} alt="" />
      </picture>
    ))}
  </div>
)

/** The airship with a photo on the billboard below it. The board stands at a slight angle, see style.css. */
function Airship({ photo, className }: { photo: string | null; className: string }) {
  const night = mode.use() === 'dark'
  const board = useRef<HTMLCanvasElement>(null)
  const glow = useRef<HTMLCanvasElement>(null)
  // Before the screen is drawn, so that the photo of the last board is there from the start.
  useLayoutEffect(
    () =>
      board.current && glow.current
        ? showOnBoard(board.current, glow.current, photo, className)
        : undefined,
    [photo, className],
  )
  const [large, small] = night ? [shipNight, shipNightSmall] : [shipDay, shipDaySmall]
  return (
    // The frame goes with the page, and the ship in it floats.
    <div className={`deep ${className}`} aria-hidden="true">
      <div className="ship">
        <div className="ship-board ship-glow">
          <canvas ref={glow} width="24" height="17" />
        </div>
        <img src={innerWidth * devicePixelRatio > 1100 ? large : small} alt="" />
        <div className="ship-board">
          <span className="ship-name">Flugpost</span>
          <canvas ref={board} width={width} height={height} />
        </div>
      </div>
    </div>
  )
}

function Home({ home }: { home: HomeModel }) {
  const { take, rest, sections } = places(home)
  const [lead] = take([...(home.lead ? [home.lead] : []), ...home.latest], 1)
  const alerts = take(home.alerts, 1)
  const folders = sections()
  const cards = take([...home.features, ...home.latest], 4 - alerts.length)
  return (
    <div className="home">
      <HomeTools />
      <div className="deck">
        <Airship photo={lead?.imageUrl ?? null} className="airship" />
        <div className="deck-lead">
          <h1 className="deck-news">
            {home.news.count} {home.news.since}
          </h1>
          {lead && <Story article={lead} home={home} look="lead" photo={false} excerpt />}
        </div>
        {/* The board is a picture, so it needs its own way into the article. */}
        {lead && (
          // biome-ignore lint/a11y/useAnchorContent: the headline beside it is the same link
          <a className="deck-board" href={storyPath(lead)} tabIndex={-1} aria-hidden="true" />
        )}
        <div className="deck-cards">
          {[...alerts, ...cards].map((article) => (
            <Story key={article.id} article={article} home={home} look="card" />
          ))}
        </div>
      </div>
      <div className="hold">
        <Sections home={home} sections={folders} />
        {home.briefing !== null && (
          <div className="hold-side">
            <Briefing home={home} />
          </div>
        )}
        <Latest home={home} articles={rest()} title={t('Latest')} />
      </div>
    </div>
  )
}

const Hero: ThemeModule['Hero'] = ({ article }) => (
  <div className="airship-hero">
    <Scene />
    <Airship photo={article.imageUrl} className="airship-near" />
  </div>
)

export const theme: ThemeModule = { Scene, Home, Hero }
