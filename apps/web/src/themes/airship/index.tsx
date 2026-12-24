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
import cityDay from '@flugpost/themes/pictures/airship/day.webp'
import cityDaySmall from '@flugpost/themes/pictures/airship/day-small.webp'
import cityNight from '@flugpost/themes/pictures/airship/night.webp'
import cityNightSmall from '@flugpost/themes/pictures/airship/night-small.webp'
import shipDay from '@flugpost/themes/pictures/airship/ship-day.webp'
import shipDaySmall from '@flugpost/themes/pictures/airship/ship-day-small.webp'
import shipNight from '@flugpost/themes/pictures/airship/ship-night.webp'
import shipNightSmall from '@flugpost/themes/pictures/airship/ship-night-small.webp'
import { useId, useState } from 'react'
import { mode } from '../../app/theme.ts'
import { Briefing, Counts, Latest, Story, storyPath } from '../parts.tsx'
import type { ThemeModule } from '../types.ts'

const Scene = () => {
  const night = mode.use() === 'dark'
  const [large, small] = night ? [cityNight, cityNightSmall] : [cityDay, cityDaySmall]
  return (
    <div className="scene" aria-hidden="true">
      <img src={large} srcSet={`${small} 1200w, ${large} 2400w`} sizes="max(100vw, 178vh)" alt="" />
    </div>
  )
}

/**
 * The airship with a photo on the billboard below it. The numbers are the corners of the board in the picture,
 * which shows it at a slight angle.
 */
function Airship({
  photo: wanted,
  view,
  className,
}: {
  photo: string | null
  view: string
  className: string
}) {
  const night = mode.use() === 'dark'
  const [broken, setBroken] = useState<string>()
  const photo = wanted === broken ? null : wanted
  const id = useId()
  const [large, small] = night ? [shipNight, shipNightSmall] : [shipDay, shipDaySmall]
  const image = (
    <g transform="matrix(0.3153 -0.0189 0.0112 0.2538 815.2 329.3)">
      <svg width="1280" height="720" aria-hidden="true">
        <image
          href={photo ?? undefined}
          width="1280"
          height="720"
          preserveAspectRatio="xMidYMid slice"
          onError={() => setBroken(photo ?? undefined)}
        />
      </svg>
    </g>
  )
  return (
    <svg
      className={className}
      viewBox={view}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <clipPath id={id}>
        <path d="M815.4 329.5 1215 305.6 1224.9 486.8 823.1 504.4z" />
      </clipPath>
      {photo && night && <g className="board-light">{image}</g>}
      <image
        href={innerWidth * devicePixelRatio > 1100 ? large : small}
        x="690"
        y="70"
        width="710"
        height="460"
      />
      <g clipPath={`url(#${id})`}>
        <path className="board" d="M800 290h440v230H800z" />
        <text
          x="1020"
          y="424"
          textAnchor="middle"
          className="board-name"
          transform="rotate(-3 1020 410)"
        >
          Flugpost
        </text>
        {photo && image}
        {/* When the photo changes, fine lines run over the board like on an old television. */}
        <pattern id={`${id}-lines`} width="8" height="3" patternUnits="userSpaceOnUse">
          <path d="M0 .75h8" stroke="#000" strokeWidth="1.5" />
        </pattern>
        <path className="board-lines" fill={`url(#${id}-lines)`} d="M800 287h440v236H800z" />
      </g>
    </svg>
  )
}

function Home({ home }: { home: HomeModel }) {
  const { take, rest } = places(home)
  const [lead] = take([...(home.lead ? [home.lead] : []), ...home.latest], 1)
  const alerts = take(home.alerts, 1)
  const cards = take([...home.features, ...home.latest], 4 - alerts.length)
  return (
    <>
      <Airship photo={lead?.imageUrl ?? null} view="690 70 710 460" className="airship" />
      <div className="home">
        <div className="deck">
          <div className="deck-lead">
            <p className="deck-news">
              {home.news.count} {home.news.since}
            </p>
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
          <div className="hold-side">
            <Briefing home={home} />
            <Counts home={home} />
          </div>
          <Latest home={home} articles={rest()} title={t('Latest')} />
        </div>
      </div>
    </>
  )
}

const Hero: ThemeModule['Hero'] = ({ article }) => (
  <div className="airship-hero">
    <Scene />
    <Airship photo={article.imageUrl} view="700 196 640 330" className="airship-near" />
  </div>
)

export const theme: ThemeModule = { Scene, Home, Hero }
