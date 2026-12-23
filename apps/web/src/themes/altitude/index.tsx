import '@fontsource-variable/figtree'
import './style.css'
import { type HomeModel, places } from '@flugpost/app/home'
import { t } from '@flugpost/app/language'
import day from '@flugpost/themes/pictures/altitude/day.webp'
import night from '@flugpost/themes/pictures/altitude/night.webp'
import { mode } from '../../app/theme.ts'
import { PlainHero } from '../../reading/Reader.tsx'
import { Briefing, Counts, Latest, Story } from '../parts.tsx'
import type { ThemeModule } from '../types.ts'

const Scene = () => (
  <div className="scene" aria-hidden="true">
    <img src={mode.use() === 'dark' ? night : day} alt="" />
  </div>
)

function Home({ home }: { home: HomeModel }) {
  const { take, rest } = places(home)
  const alerts = take(home.alerts, 2)
  const best = [...(home.lead ? [home.lead] : []), ...home.features, ...home.latest]
  const main = take(best, 2)
  const more = take(best, 6 - alerts.length)
  return (
    <div className="home">
      <div className="sky">
        <h1 className="sky-news">
          {home.news.count} <span>{home.news.since}</span>
        </h1>
        <Briefing home={home} />
        <Counts home={home} />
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
        <Latest home={home} articles={rest()} title={t('Latest')} />
      </div>
    </div>
  )
}

export const theme: ThemeModule = { Scene, Home, Hero: PlainHero }
