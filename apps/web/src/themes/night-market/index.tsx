import '@fontsource/chakra-petch/latin-400.css'
import '@fontsource/chakra-petch/latin-500.css'
import '@fontsource/chakra-petch/latin-600.css'
import '@fontsource/chakra-petch/latin-ext-400.css'
import '@fontsource/chakra-petch/latin-ext-500.css'
import '@fontsource/chakra-petch/latin-ext-600.css'
import './style.css'
import { type HomeModel, places } from '@flugpost/app/home'
import street from '@flugpost/themes/pictures/night-market/street.webp'
import streetLight from '@flugpost/themes/pictures/night-market/street-light.webp'
import { mode } from '../../app/theme.ts'
import { HomeTools } from '../../reading/Filters.tsx'
import { Photo } from '../../ui/index.tsx'
import { Briefing, Latest, Sections, Story, SummaryTeaser } from '../parts.tsx'
import type { ThemeModule } from '../types.ts'

const Scene = () => (
  <div className="scene" aria-hidden="true">
    <img className="deep" src={mode.use() === 'dark' ? street : streetLight} alt="" />
  </div>
)

function Home({ home }: { home: HomeModel }) {
  const { take, rest, sections } = places(home)
  const alerts = take(home.alerts, 1)
  const [lead] = take([home.lead, ...home.latest], 1)
  const folders = sections()
  const stalls = take([...home.features, ...home.latest], 4 - alerts.length)
  return (
    <div className="home">
      <HomeTools />
      <div className="market">
        {lead && <Story article={lead} home={home} look="lead" window />}
        <div className="market-side">
          {alerts.map((article) => (
            <Story key={article.id} article={article} home={home} look="alert" photo={false} />
          ))}
          <div className="stalls">
            {stalls.map((article) => (
              <Story key={article.id} article={article} home={home} look="stall" />
            ))}
          </div>
        </div>
      </div>
      <Sections home={home} sections={folders} panel="cut" />
      <div className="market-rest">
        {(home.briefing !== null || home.teaser) && (
          <div className="market-told">
            {home.briefing !== null && (
              <section className="cut machine">
                <Briefing home={home} />
              </section>
            )}
            {home.teaser && (
              <div className="cut">
                <SummaryTeaser home={home} />
              </div>
            )}
          </div>
        )}
        <div className="cut">
          <Latest home={home} articles={rest()} />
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
