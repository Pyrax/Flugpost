import type { Way } from './paint.ts'
import type { Spot } from './sphere.ts'

interface Flight extends Way {
  key: string
  isChosen: boolean
  /** Seconds until the next letter takes off. */
  wait: number
  /** From nothing to 1, in even steps. The route itself begins and ends softly. */
  part: number
}

const { abs, min } = Math
const soft = (part: number) => part * part * (3 - 2 * part)
const keyOf = ({ lat, lon }: Spot) => `${lat} ${lon}`

/** The one of the chosen story stands out. */
const strengthOf = (isChosen: boolean) => (isChosen ? 0.9 : 0.24)

/** One route goes on: first it grows, and then letters fly along it as long as somebody is there. */
function fly(flight: Flight, seconds: number, isAwake: boolean, pause: number): boolean {
  const { isChosen } = flight
  flight.wait -= seconds
  if (flight.wait > 0) return isAwake || flight.part < 1
  if (flight.part < 1) {
    flight.part = min(1, flight.part + seconds / 1.5)
    flight.grown = soft(flight.part)
    // The first letter draws the route.
    flight.letter = flight.grown
    return true
  }
  if (flight.letter < 1.3) {
    flight.letter += seconds / (isChosen ? 2.4 : 3.4)
    return true
  }
  if (!isAwake) return false
  flight.letter = 0
  flight.wait = isChosen ? 0.9 : pause
  return true
}

/** The routes from the places of the news to the person, and the letters on them. */
export function flights() {
  let all: Flight[] = []
  return {
    ways: (): Way[] => all,
    plan(places: Spot[], chosen: Spot | undefined): void {
      const before = new Map(all.map((flight) => [flight.key, flight]))
      all = places.map((from, index) => {
        const key = keyOf(from)
        const isChosen = chosen !== undefined && key === keyOf(chosen)
        const old = before.get(key)
        if (old) return { ...old, isChosen, wait: isChosen ? 0 : old.wait }
        const wait = isChosen ? 0 : 0.5 + index * 0.16
        const strong = strengthOf(isChosen)
        return { key, from, isChosen, wait, strong, part: 0, grown: 0, letter: 2 }
      })
    },
    /** All routes are there at once, and nothing flies. */
    settle(): void {
      for (const flight of all)
        Object.assign(flight, { part: 1, grown: 1, letter: 2, strong: strengthOf(flight.isChosen) })
    },
    /** Goes on for a moment and answers whether anything still moves. */
    step(seconds: number, isAwake: boolean): boolean {
      let isMoving = false
      for (const [index, flight] of all.entries()) {
        const off = strengthOf(flight.isChosen) - flight.strong
        flight.strong += off * min(1, seconds * 5)
        // Of one that is on its way, the end has to be seen.
        const isOnItsWay = fly(flight, seconds, isAwake, 3 + (index % 5) * 1.3)
        isMoving = isOnItsWay || isMoving || abs(off) > 0.01
      }
      return isMoving
    },
  }
}
