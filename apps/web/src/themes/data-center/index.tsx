import '@fontsource-variable/overpass'
import './style.css'
import { type HomeModel, places } from '@flugpost/app/home'
import { dataCenter } from '@flugpost/themes/on-demand'
import { useEffect, useRef, useState } from 'react'
import { useLost } from '../../app/lost.ts'
import { useUpright } from '../../app/platform.ts'
import { look, mode } from '../../app/theme.ts'
import { HomeTools } from '../../reading/Filters.tsx'
import { PlainHero } from '../../reading/open.tsx'
import { Hold, Story } from '../parts.tsx'
import { usePicture } from '../pictures.ts'
import type { ThemeModule } from '../types.ts'
import { type Hall, openHall } from './hall.ts'
import { shine } from './shine.ts'

const hide = ({ currentTarget }: { currentTarget: HTMLElement }) => {
  currentTarget.hidden = true
}

/**
 * The aisle between the racks. The picture is there first. As soon as the graphics chip has it, the hall is a scene of a
 * few planes in which one can look around, see planes.ts, with routers that blink and a light that is about to fail.
 */
const Scene: ThemeModule['Scene'] = ({ view, reading }) => {
  const isDark = mode.use() === 'dark'
  const isNarrow = useUpright()
  // A plugin may have a color in the place of the hall.
  const isShown = look.use().colors?.picture ?? true
  const pictures = {
    lit: usePicture(isDark ? dataCenter.hallDark : dataCenter.hallLight),
    litNarrow: usePicture(isDark ? dataCenter.hallDarkNarrow : dataCenter.hallLightNarrow),
    off: usePicture(isDark ? dataCenter.hallDarkOff : dataCenter.hallLightOff),
    offNarrow: usePicture(isDark ? dataCenter.hallDarkOffNarrow : dataCenter.hallLightOffNarrow),
    rack: usePicture(dataCenter.rack),
  }
  const { rack } = pictures
  const lit = isNarrow ? pictures.litNarrow : pictures.lit
  const off = isNarrow ? pictures.offNarrow : pictures.off
  // While someone reads, nothing moves.
  const isLive = view === 'home' && !reading
  // An article or the settings cover the hall, so it is only a picture until someone comes to Home.
  const [wasLive, setWasLive] = useState(isLive)
  if (isLive && !wasLive) setWasLive(true)
  const scene = useRef<HTMLDivElement>(null)
  const [hall, setHall] = useState<Hall>()
  useEffect(() => {
    if (!wasLive || matchMedia('(forced-colors: active)').matches) return
    const canvas = document.createElement('canvas')
    const mine = openHall(canvas)
    if (!mine) return
    canvas.className = 'hall-planes'
    scene.current?.querySelector('.hall-front')?.append(canvas)
    setHall(mine)
    return () => mine.leave()
  }, [wasLive])
  useEffect(() => {
    if (isShown && lit && off && rack) hall?.paint({ sheets: { lit, off, rack }, isDark, isNarrow })
  }, [hall, isShown, lit, off, rack, isDark, isNarrow])
  useEffect(() => {
    if (!hall || !lit) return
    const sizes = new ResizeObserver(hall.resize)
    for (const it of scene.current?.querySelectorAll('.hall, .hall-planes') ?? []) sizes.observe(it)
    return () => sizes.disconnect()
  }, [hall, lit])
  useEffect(() => hall?.live(isLive), [hall, isLive])
  return (
    <div ref={scene} className="scene" aria-hidden="true">
      {lit && <img key={lit} className="hall" src={lit} alt="" onError={hide} />}
      {/* The scene has a place of its own, so that the next picture comes before it as well. */}
      <div className="hall-front" />
    </div>
  )
}

/** The light of a photo on the hall around the screen, and in the floor below it. */
function Shine({ photo }: { photo: string | null }) {
  const here = useLost(photo) ? null : photo
  const isDark = mode.use() === 'dark'
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (canvas.current) return shine(canvas.current, here, isDark)
  }, [here, isDark])
  return (
    <div className="shine" aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  )
}

function Home({ home }: { home: HomeModel }) {
  const { take, rest, sections } = places(home)
  const [lead] = take([home.lead, ...home.latest], 1)
  const alerts = take(home.alerts, 1)
  const folders = sections()
  const units = [...alerts, ...take([...home.features, ...home.latest], 5 - alerts.length)]
  const unit = (article: (typeof units)[number]) => (
    <Story key={article.id} article={article} home={home} look="unit" />
  )
  return (
    <div className="home">
      <HomeTools />
      {/* The top story hangs beside the rack, and is the first one to read all the same. */}
      <div className="deck">
        {lead && (
          <div className="screen">
            <Shine photo={lead.imageUrl} />
            <Story article={lead} home={home} look="lead" excerpt />
            <span className="screen-name" aria-hidden="true">
              {home.namesOf(lead).outlet}
            </span>
          </div>
        )}
        {units.length > 0 && (
          <div className="rack">
            {units.map(unit)}
            <span className="vent" />
          </div>
        )}
      </div>
      <Hold home={home} sections={folders} articles={rest()} />
    </div>
  )
}

export const theme: ThemeModule = { Scene, Home, Hero: PlainHero }
