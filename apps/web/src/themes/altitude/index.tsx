import '@fontsource-variable/figtree'
import './style.css'
import { type HomeModel, places } from '@flugpost/app/home'
import { altitude } from '@flugpost/themes/on-demand'
import { useLayoutEffect } from 'react'
import { mode } from '../../app/theme.ts'
import { HomeTools } from '../../reading/Filters.tsx'
import { PlainHero } from '../../reading/open.tsx'
import { Briefing, Latest, Sections, Story, SummaryTeaser } from '../parts.tsx'
import { usePicture } from '../pictures.ts'
import type { ThemeModule } from '../types.ts'

/** The sky, and in front of it the clouds or the mountains out of the same photo. */
const Scene = () => {
  const isNight = mode.use() === 'dark'
  const sky = usePicture(isNight ? altitude.night : altitude.day)
  const near = usePicture(isNight ? altitude.mountains : altitude.clouds)
  // A message is a piece of it, see style.css.
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--sky-photo', sky ? `url("${sky}")` : 'none')
  }, [sky])
  return (
    <div className="scene" aria-hidden="true">
      {sky && <img className="deep sky-far" src={sky} alt="" />}
      {near && <img className="deep sky-near" src={near} alt="" loading="lazy" />}
    </div>
  )
}

function Home({ home }: { home: HomeModel }) {
  const { take, rest, sections } = places(home)
  const alerts = take(home.alerts, 2)
  const best = [home.lead, ...home.features, ...home.latest]
  const main = take(best, 2)
  const folders = sections()
  const more = take(best, 6 - alerts.length)
  return (
    <div className="home">
      <HomeTools />
      <div className="sky">
        <Briefing home={home} />
        <SummaryTeaser home={home} />
      </div>
      <div className="ground">
        <div className="ground-main">
          {main.map((article) => (
            <Story key={article.id} article={article} home={home} look="main" excerpt />
          ))}
        </div>
        <div className="ground-more">
          {[...alerts, ...more].map((article) => (
            <Story key={article.id} article={article} home={home} look="small" />
          ))}
        </div>
        <Sections home={home} sections={folders} />
        <Latest home={home} articles={rest()} />
      </div>
    </div>
  )
}

export const theme: ThemeModule = { Scene, Home, Hero: PlainHero }
