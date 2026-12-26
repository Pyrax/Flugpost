import '@fontsource-variable/ibm-plex-sans'
import '@fontsource/ibm-plex-sans-condensed/latin-500.css'
import '@fontsource/ibm-plex-sans-condensed/latin-ext-500.css'
import './style.css'
import { type HomeModel, places } from '@flugpost/app/home'
import { circuit } from '@flugpost/themes/on-demand'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { mode } from '../../app/theme.ts'
import { HomeTools } from '../../reading/Filters.tsx'
import { Photo } from '../../ui/index.tsx'
import { Hold, Story } from '../parts.tsx'
import { usePicture } from '../pictures.ts'
import type { ThemeModule } from '../types.ts'
import { lightUp } from './light.ts'
import { type Box, type Line, linesOn, type Point, stubsOf } from './lines.ts'

const Scene = () => {
  const isDark = mode.use() === 'dark'
  const wide = usePicture(isDark ? circuit.boardDark : circuit.boardLight)
  const narrow = usePicture(isDark ? circuit.boardDarkNarrow : circuit.boardLightNarrow)
  return (
    <div className="scene" aria-hidden="true">
      {wide && (
        <picture>
          <source media="(max-width: 820px) and (orientation: portrait)" srcSet={narrow} />
          <img className="deep" src={wide} alt="" />
        </picture>
      )}
    </div>
  )
}

/** Without a connection, the web app may lack a picture. */
const hide = ({ currentTarget }: { currentTarget: HTMLElement }) => {
  currentTarget.hidden = true
}

/**
 * The chip around the photo of the top story. It is there three times, each with the lamp in another place. One fades
 * into the next, and so the light wanders over the gold.
 */
function Chip({ name }: { name?: string }) {
  const isDark = mode.use() === 'dark'
  const lamps = [
    usePicture(isDark ? circuit.chipDarkLeft : circuit.chipLightLeft),
    usePicture(isDark ? circuit.chipDarkMiddle : circuit.chipLightMiddle),
    usePicture(isDark ? circuit.chipDarkRight : circuit.chipLightRight),
  ]
  return (
    <div className="chip" aria-hidden="true">
      {lamps.map(
        (lamp, at) =>
          lamp && (
            <img
              key={lamp}
              className={`lamp-${at}`}
              src={lamp}
              alt=""
              // Whoever comes back from an article must not see the photo without its chip.
              decoding={at === 0 ? 'sync' : 'async'}
              onError={hide}
            />
          ),
      )}
      <span className="lid">{name}</span>
    </div>
  )
}

const pathOf = (points: Point[]) =>
  `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`
/** Drawn with a round end, a line without length is a dot. */
const dot = ([x, y]: Point) => `M${x.toFixed(1)} ${y.toFixed(1)}h0`

interface Drawing {
  lines: Line[]
  copper: string
  holes: string
  /** Where a line reaches its story, there is a bit of gold below the edge of it. */
  pads: string
}

function drawingOf(deck: HTMLElement): Drawing | undefined {
  const from = deck.getBoundingClientRect()
  const boxOf = (part: HTMLElement): Box => {
    const { left, top, right, bottom } = part.getBoundingClientRect()
    return {
      left: left - from.left,
      top: top - from.top,
      right: right - from.left,
      bottom: bottom - from.top,
    }
  }
  const chip = deck.querySelector<HTMLElement>('.chip')
  if (!chip?.offsetWidth) return
  const stories = [...deck.querySelectorAll<HTMLElement>('.story-card')].map(boxOf)
  const box = boxOf(chip)
  const lines = stories.length > 0 ? linesOn(deck.offsetWidth, box, stories) : []
  const stubs = stubsOf(deck.offsetWidth, box, lines)
  const ends = (some: Line[]) => some.map(({ points }) => points.at(-1) as Point)
  return {
    lines,
    copper: [...lines, ...stubs].map(({ points }) => pathOf(points)).join(''),
    holes: ends(stubs).map(dot).join(''),
    pads: lines
      .map(({ points }) => {
        const [[from], [x, y]] = points.slice(-2) as [Point, Point]
        const side = from < x ? -1 : 1
        return `M${x + side * 7} ${y}H${x - side * 6}`
      })
      .join(''),
  }
}

/** What lies between the stories: the lines on the board, and the light that runs along them. */
function Lines({ unread, onRest }: { unread: number[]; onRest: (isResting: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [drawing, setDrawing] = useState<Drawing>()
  useLayoutEffect(() => {
    const deck = box.current?.parentElement
    if (!deck) return
    const measure = () =>
      setDrawing((before) => {
        const next = drawingOf(deck)
        return next?.copper === before?.copper ? before : next
      })
    measure()
    const observer = new ResizeObserver(measure)
    for (const part of [deck, ...deck.children]) observer.observe(part)
    return () => observer.disconnect()
  }, [])
  const read = useRef(unread)
  read.current = unread
  const rest = useRef(onRest)
  rest.current = onRest
  const color = mode.use()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the light has another color at night
  useEffect(() => {
    const deck = box.current?.parentElement
    if (!drawing || !deck || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    return lightUp({
      canvases: [...deck.querySelectorAll<HTMLCanvasElement>('.lines canvas')],
      lines: drawing.lines,
      isUnread: (goal) => read.current.includes(goal),
      onRest: (isResting) => rest.current(isResting),
      onArrival: (goal) => {
        const lamp = deck.querySelectorAll('.story-card')[goal]
        lamp?.animate(
          { opacity: [0, 1, 0] },
          { duration: 700, easing: 'ease-out', pseudoElement: '::after' },
        )
      },
    })
  }, [drawing, color])
  return (
    <div ref={box} className="lines" aria-hidden="true">
      {drawing && (
        <svg aria-hidden="true">
          <path className="line-gap" d={drawing.copper} />
          <path className="line-edge" d={drawing.copper} />
          <path className="line-copper" d={drawing.copper} />
          <path className="line-rim" d={drawing.holes} />
          <path className="line-hole" d={drawing.holes} />
          <path className="line-pad" d={drawing.pads} />
        </svg>
      )}
      <canvas />
      <canvas />
    </div>
  )
}

function Home({ home }: { home: HomeModel }) {
  const { take, rest, sections } = places(home)
  const [lead] = take([home.lead, ...home.latest], 1)
  const alerts = take(home.alerts, 1)
  const folders = sections()
  const cards = [...alerts, ...take([...home.features, ...home.latest], 4 - alerts.length)]
  const [isResting, setResting] = useState(false)
  return (
    <div className="home">
      <HomeTools />
      {/* The top story stands in the middle, and is the first one to read all the same. */}
      <div className="deck" data-id={lead?.id} data-resting={isResting}>
        <Lines
          key={cards.map(({ id }) => id).join()}
          unread={cards.flatMap(({ read }, at) => (read ? [] : at))}
          onRest={setResting}
        />
        {lead && (
          <div className="core">
            <Story article={lead} home={home} look="lead" excerpt />
            <Chip name={home.namesOf(lead).outlet} />
          </div>
        )}
        {cards.map((article) => (
          <Story key={article.id} article={article} home={home} look="card" />
        ))}
      </div>
      <Hold home={home} sections={folders} articles={rest()} />
    </div>
  )
}

const Hero: ThemeModule['Hero'] = ({ article }) =>
  article.imageUrl && (
    <div className="card-slot">
      <div>
        <Photo src={article.imageUrl} eager />
      </div>
    </div>
  )

export const theme: ThemeModule = { Scene, Home, Hero }
