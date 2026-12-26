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
import dayFar from '@flugpost/themes/pictures/airship/day-far.avif'
import dayFarNarrow from '@flugpost/themes/pictures/airship/day-far-narrow.avif'
import dayMiddle from '@flugpost/themes/pictures/airship/day-middle.avif'
import dayMiddleNarrow from '@flugpost/themes/pictures/airship/day-middle-narrow.avif'
import dayNear from '@flugpost/themes/pictures/airship/day-near.avif'
import dayNearNarrow from '@flugpost/themes/pictures/airship/day-near-narrow.avif'
import nightFar from '@flugpost/themes/pictures/airship/night-far.avif'
import nightFarNarrow from '@flugpost/themes/pictures/airship/night-far-narrow.avif'
import nightMiddle from '@flugpost/themes/pictures/airship/night-middle.avif'
import nightMiddleNarrow from '@flugpost/themes/pictures/airship/night-middle-narrow.avif'
import nightNear from '@flugpost/themes/pictures/airship/night-near.avif'
import nightNearNarrow from '@flugpost/themes/pictures/airship/night-near-narrow.avif'
import shipDay from '@flugpost/themes/pictures/airship/ship-day.avif'
import shipDaySmall from '@flugpost/themes/pictures/airship/ship-day-small.avif'
import shipNight from '@flugpost/themes/pictures/airship/ship-night.avif'
import shipNightSmall from '@flugpost/themes/pictures/airship/ship-night-small.avif'
import { useLayoutEffect, useRef } from 'react'
import { useLost } from '../../app/lost.ts'
import { mode } from '../../app/theme.ts'
import { HomeTools } from '../../reading/Filters.tsx'
import { Hold, Story, storyPath } from '../parts.tsx'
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
function Airship({
  photo,
  className,
  isHidden,
}: {
  photo: string | null
  className: string
  /** From a screen reader. Above an article, the board is a button that shows the photo large, see LargePicture.tsx. */
  isHidden?: boolean
}) {
  const night = mode.use() === 'dark'
  // One that could not be loaded comes as soon as it is worth another try.
  const here = useLost(photo) ? null : photo
  const board = useRef<HTMLCanvasElement>(null)
  const glow = useRef<HTMLCanvasElement>(null)
  // Before the screen is drawn, so that the photo of the last board is there from the start.
  useLayoutEffect(
    () =>
      board.current && glow.current
        ? showOnBoard(board.current, glow.current, here, className)
        : undefined,
    [here, className],
  )
  const [large, small] = night ? [shipNight, shipNightSmall] : [shipDay, shipDaySmall]
  return (
    // The frame goes with the page, and the ship in it floats.
    <div className={`deep ${className}`} aria-hidden={isHidden}>
      <div className="ship">
        <div className="ship-board ship-glow" aria-hidden="true">
          <canvas ref={glow} width="24" height="17" />
        </div>
        <img src={innerWidth * devicePixelRatio > 1100 ? large : small} alt="" />
        <div className="ship-board">
          <span className="ship-name" aria-hidden="true">
            Flugpost
          </span>
          <canvas ref={board} width={width} height={height} />
        </div>
      </div>
    </div>
  )
}

function Home({ home }: { home: HomeModel }) {
  const { take, rest, sections } = places(home)
  const [lead] = take([home.lead, ...home.latest], 1)
  const alerts = take(home.alerts, 1)
  const folders = sections()
  const cards = take([...home.features, ...home.latest], 4 - alerts.length)
  return (
    <div className="home">
      <HomeTools />
      <div className="deck">
        <Airship photo={lead?.imageUrl ?? null} className="airship" isHidden />
        <div className="deck-lead">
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
      <Hold home={home} sections={folders} articles={rest()} />
    </div>
  )
}

const Hero: ThemeModule['Hero'] = ({ article }) => (
  <div className="airship-hero hero-wide">
    <Scene />
    <Airship photo={article.imageUrl} className="airship-near" />
  </div>
)

export const theme: ThemeModule = { Scene, Home, Hero }
