import type { ArticleRow } from '@flugpost/core'
import { type Mode, themeOf } from '@flugpost/themes'
import { globe } from '@flugpost/themes/on-demand'
import { type ReactNode, useInsertionEffect, useLayoutEffect, useRef, useState } from 'react'
import { type Look, look, mode } from '../../app/theme.ts'
import { usePicture } from '../pictures.ts'
import { listenToHand } from './hand.ts'
import type { Place } from './names.ts'
import { type Maps, margin } from './paint.ts'
import { type Spot, turnedTo } from './sphere.ts'
import { type Colors, createStage, type Pin, type Stage } from './stage.ts'

/** A story and the place that it is about. */
export interface Stop {
  article: ArticleRow
  place: Place
}

/**
 * There is only one, because its maps take a while to unpack. It stays when Home is built again, and goes when the theme
 * does.
 */
let stage: Stage | undefined

const isSame = (a: Spot, b: Spot) => a.lat === b.lat && a.lon === b.lon

/** The maps of the moment, as soon as they are on this device. */
function useMaps(): Maps | undefined {
  const isDark = mode.use() === 'dark'
  const hasPicture = look.use().colors?.picture ?? true
  const ground = usePicture(isDark ? globe.day : globe.chart)
  const relief = usePicture(globe.relief)
  const lights = usePicture(globe.lights)
  return hasPicture && ground && relief && lights ? { ground, relief, lights } : undefined
}

/** A color as red, green and blue between nothing and 1. A plugin may write it in any way that CSS knows. */
function partsOf(color: string): number[] {
  const brush = document.createElement('canvas').getContext('2d')
  if (!brush) return [0.5, 0.5, 0.5]
  brush.fillStyle = color
  brush.fillRect(0, 0, 1, 1)
  return [...brush.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((part) => part / 255)
}

/** The colors of the drawing, from the theme or from a plugin that changes them. */
function colorsFor({ theme, colors }: Look, now: Mode): Colors {
  const { onScene, onSceneAccent, scrim } = {
    ...themeOf('globe')[now],
    ...(theme === 'globe' ? colors?.[now] : undefined),
  }
  const [sky, ink] = [partsOf(scrim), partsOf(onScene)]
  return {
    ink: partsOf(onSceneAccent),
    rim: now === 'dark' ? [0.02, 0.03, 0.06] : [1, 1, 1],
    bare: sky.map((part, at) => part * 0.88 + (ink[at] ?? 0) * 0.12),
    isDark: now === 'dark',
  }
}

/** Some graphics chips can do less than they say. */
function open(start: Spot): Stage | undefined {
  try {
    return createStage(start)
  } catch {
    return undefined
  }
}

/** Keeps the name at its place on the globe, and the line from there to the card with the photo. */
function follow(box: HTMLElement, { canvas }: Stage) {
  const [name, line] = ['.globe-name', '.globe-line'].map((it) =>
    box.querySelector<HTMLElement>(it),
  )
  let edge: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'> | undefined
  let half = 0
  return {
    measure() {
      half = canvas.clientWidth / 2
      // A story without a photo has no card.
      const card = box.querySelector<HTMLElement>('.globe-card')
      const below = box.parentElement?.querySelector<HTMLElement>('.wires')
      edge = undefined
      if (!card || !below) return
      const end = box.offsetTop + card.offsetTop + card.offsetHeight
      // In a low window, the stories below come up to it, and then it makes way.
      const up = Math.max(0, end + 12 - below.offsetTop)
      card.style.translate = `0 ${-up}px`
      const [left, top] = [card.offsetLeft, card.offsetTop - up]
      edge = { left, top, right: left + card.offsetWidth, bottom: top + card.offsetHeight }
    },
    move(pin: Pin | undefined) {
      const seen = pin?.seen ?? 0
      if (name) name.style.opacity = String(seen)
      if (line) line.style.opacity = '0'
      if (!pin) return
      const x = half + (pin.x * half) / margin
      const y = half - (pin.y * half) / margin
      if (name) name.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
      if (!line || !edge) return
      const [toX, toY] = [
        Math.min(edge.right, Math.max(edge.left, x)),
        Math.min(edge.bottom, Math.max(edge.top, y)),
      ]
      const far = Math.hypot(toX - x, toY - y)
      if (far < 20) return
      line.style.opacity = String(seen)
      const angle = Math.atan2(toY - y, toX - x)
      line.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${angle.toFixed(4)}rad)`
      line.style.width = `${far.toFixed(1)}px`
    },
  }
}

export function Globe({
  stops,
  chosen,
  at,
  home,
  onPoint,
  onTurn,
  children,
}: {
  stops: Stop[]
  /** Where it turns to. Without a place, it drifts on. */
  chosen: Place | undefined
  at: [x: number, y: number]
  home: Place | undefined
  onPoint: (stop: Stop | undefined, isTap: boolean) => void
  /** A hand turns the globe itself. */
  onTurn: () => void
  /** The card with the photo, which a line connects with its place. */
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const [isFlat, setFlat] = useState(false)
  const maps = useMaps()
  const now = look.use()
  const brightness = mode.use()
  const signs = useRef<ReturnType<typeof follow>>(undefined)
  const latest = useRef({ stops, onPoint, onTurn })
  latest.current = { stops, onPoint, onTurn }

  // Before the screen is drawn, so that the globe of the last time is there from the start.
  // biome-ignore lint/correctness/useExhaustiveDependencies: where it begins matters only once
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    stage ??= open(turnedTo(chosen ?? home ?? { lat: 30, lon: 10 }, ...at))
    const mine = stage
    if (!mine) return setFlat(true)
    element.prepend(mine.canvas)
    const mySigns = follow(element, mine)
    signs.current = mySigns
    const sizes = new ResizeObserver(() => {
      mySigns.measure()
      mine.resize()
      mine.wake()
    })
    sizes.observe(element)
    mySigns.measure()
    mine.begin(mySigns.move)
    const stopListening = listenToHand(mine, {
      point(place, isTap) {
        const stop = latest.current.stops.find((it) => place && isSame(it.place, place))
        latest.current.onPoint(stop, isTap)
      },
      turn: () => latest.current.onTurn(),
    })
    return () => {
      stopListening()
      sizes.disconnect()
      mine.end()
    }
  }, [])

  // Behind an article, Home only hides, and then React keeps this kind of effect. With another theme, it is gone.
  useInsertionEffect(
    () => () => {
      setTimeout(() => {
        if (!stage || stage.canvas.isConnected) return
        stage.leave()
        stage = undefined
      }, 1000)
    },
    [],
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: the maps are another object each time
  useLayoutEffect(() => {
    stage?.paint(colorsFor(now, brightness), maps)
  }, [now, brightness, maps && Object.values(maps).join()])

  const key = stops.map(({ place }) => `${place.lat} ${place.lon}`).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the places are in the key
  useLayoutEffect(() => {
    signs.current?.measure()
    stage?.show({ places: stops.map(({ place }) => place), chosen, home, at })
  }, [key, chosen, home, ...at])

  const wake = () => stage?.wake()
  return (
    <div className="globe deep" ref={box} onPointerEnter={wake} aria-hidden="true">
      {isFlat && <div className="globe-flat" style={flat(maps, chosen)} />}
      <span className="globe-line" />
      <span className="globe-name">{chosen?.name}</span>
      {children}
    </div>
  )
}

/** Where nothing can draw a ball, the map slides behind a round window. It shows half of the earth. */
const flat = (maps: Maps | undefined, { lon }: { lon: number } = { lon: 0 }) => ({
  backgroundImage: maps && `url("${maps.ground}")`,
  backgroundPositionX: `${((lon + 90) / 180) * 100}%`,
})
