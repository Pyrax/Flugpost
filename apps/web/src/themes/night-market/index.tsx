import '@fontsource/chakra-petch/latin-400.css'
import '@fontsource/chakra-petch/latin-500.css'
import '@fontsource/chakra-petch/latin-600.css'
import '@fontsource/chakra-petch/latin-ext-400.css'
import '@fontsource/chakra-petch/latin-ext-500.css'
import '@fontsource/chakra-petch/latin-ext-600.css'
import './style.css'
import { type HomeModel, places } from '@flugpost/app/home'
import { t } from '@flugpost/app/language'
import street from '@flugpost/themes/pictures/night-market/street.webp'
import streetLight from '@flugpost/themes/pictures/night-market/street-light.webp'
import { mode } from '../../app/theme.ts'
import { HomeTools } from '../../reading/Filters.tsx'
import { Photo } from '../../ui/index.tsx'
import { Briefing, Latest, Story } from '../parts.tsx'
import { Sections } from '../Sections.tsx'
import type { ThemeModule } from '../types.ts'

const Scene = () => (
  <div className="scene" aria-hidden="true">
    <img className="deep" src={mode.use() === 'dark' ? street : streetLight} alt="" />
  </div>
)

function Home({ home }: { home: HomeModel }) {
  const { take, rest, sections } = places(home)
  const [alert] = take(home.alerts, 1)
  const [lead] = take([...(home.lead ? [home.lead] : []), ...home.latest], 1)
  const folders = sections()
  const stalls = take([...home.features, ...home.latest], 3)
  const list = take(home.latest, 5)
  return (
    <div className="home">
      <HomeTools />
      <div className="market">
        <div className="market-main">
          {lead && <Story article={lead} home={home} look="lead" window />}
          <div className="stalls">
            {stalls.map((article) => (
              <Story key={article.id} article={article} home={home} look="stall" />
            ))}
          </div>
        </div>
        <div className="market-side">
          {alert && <Story article={alert} home={home} look="alert" photo={false} />}
          <section className="cut board">
            <h1 className="board-title">
              <span>{home.news.count}</span> {home.news.since}
            </h1>
            {list.map((article) => (
              <Story key={article.id} article={article} home={home} look="small" />
            ))}
          </section>
        </div>
      </div>
      <Sections home={home} sections={folders} panel="cut" />
      <div className="market-rest">
        {home.briefing !== null && (
          <section className="cut machine">
            <Briefing home={home} />
          </section>
        )}
        <div className="cut">
          <Latest home={home} articles={rest()} title={t('Latest')} />
        </div>
      </div>
    </div>
  )
}

const Hero: ThemeModule['Hero'] = ({ article }) => (
  <div className="hero-cut">
    <Photo src={article.imageUrl} eager />
  </div>
)

export const theme: ThemeModule = { Scene, Home, Hero }
