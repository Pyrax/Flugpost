import '@fontsource-variable/figtree'
import './style.css'
import { type HomeModel, places } from '@flugpost/app/home'
import { t } from '@flugpost/app/language'
import day from '@flugpost/themes/pictures/altitude/day.webp'
import clouds from '@flugpost/themes/pictures/altitude/day-near.webp'
import night from '@flugpost/themes/pictures/altitude/night.webp'
import mountains from '@flugpost/themes/pictures/altitude/night-near.webp'
import { mode } from '../../app/theme.ts'
import { HomeTools } from '../../reading/Filters.tsx'
import { PlainHero } from '../../reading/Reader.tsx'
import { Briefing, Latest, Story } from '../parts.tsx'
import { Sections } from '../Sections.tsx'
import type { ThemeModule } from '../types.ts'

/** The sky, and in front of it the clouds or the mountains out of the same photo. */
const Scene = () => {
  const [sky, near] = mode.use() === 'dark' ? [night, mountains] : [day, clouds]
  return (
    <div className="scene" aria-hidden="true">
      <img className="deep sky-far" src={sky} alt="" />
      <img className="deep sky-near" src={near} alt="" loading="lazy" />
    </div>
  )
}

function Home({ home }: { home: HomeModel }) {
  const { take, rest, sections } = places(home)
  const alerts = take(home.alerts, 2)
  const best = [...(home.lead ? [home.lead] : []), ...home.features, ...home.latest]
  const main = take(best, 2)
  const folders = sections()
  const more = take(best, 6 - alerts.length)
  return (
    <div className="home">
      <HomeTools />
      <div className="sky">
        <h1 className="sky-news">
          {home.news.count} <span>{home.news.since}</span>
        </h1>
        <Briefing home={home} />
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
        <Latest home={home} articles={rest()} title={t('Latest')} />
      </div>
    </div>
  )
}

export const theme: ThemeModule = { Scene, Home, Hero: PlainHero }
