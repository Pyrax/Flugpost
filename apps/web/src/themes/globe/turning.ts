import { between, type Spot, shortest } from './sphere.ts'

/** The strongest tilt. Beyond it, the poles would be in the middle and north no longer up. */
const steep = 62
const { abs, exp, sin } = Math

/** An angle that follows another one like a weight on a soft spring, which never swings beyond its end. */
function spring(at: number) {
  let speed = 0
  return {
    get at() {
      return at
    },
    get speed() {
      return speed
    },
    follow(to: number, strength: number, seconds: number) {
      const off = at - to
      const push = (speed + strength * off) * seconds
      const left = exp(-strength * seconds)
      at = to + (off + push) * left
      speed = (speed - strength * push) * left
    },
    /** Runs on by itself and gets slower. */
    roll(seconds: number) {
      at += speed * seconds
      speed *= exp(-1.8 * seconds)
    },
    set(next: number, nextSpeed = 0) {
      at = next
      speed = nextSpeed
    },
  }
}

/**
 * How the globe turns. It begins and ends each way softly, also when another place is chosen halfway: the globe follows a
 * point that is itself on its way to the place.
 */
export function turning(start: Spot) {
  const [guideLon, guideLat] = [spring(start.lon), spring(start.lat)]
  const [lon, lat] = [spring(start.lon), spring(start.lat)]
  let aim: Spot | undefined
  let strength = 3
  let time = 0

  const middle = (): Spot => ({ lon: shortest(lon.at), lat: lat.at })
  const jump = (to: Spot) => {
    for (const one of [lon, guideLon]) one.set(to.lon)
    for (const one of [lat, guideLat]) one.set(to.lat)
  }
  return {
    middle,
    /** Turns to a place, or drifts on when there is none. */
    to(next: Spot | undefined) {
      if (next && next.lon === aim?.lon && next.lat === aim.lat) return
      aim = next
      if (!next) return
      // From here on it is the shorter way around.
      const base = shortest(lon.at)
      guideLon.set(base + guideLon.at - lon.at, guideLon.speed)
      lon.set(base, lon.speed)
      const way = abs(shortest(next.lon - base)) + abs(next.lat - lat.at)
      strength = 5.6 - 2.4 * between(0, way / 120, 1)
    },
    jump() {
      if (aim) jump(aim)
    },
    /** A hand holds it. */
    hold(at: Spot) {
      aim = undefined
      jump({ lon: at.lon, lat: between(-steep, at.lat, steep) })
    },
    /** The hand lets go, with this many degrees per second. */
    release(speed: Spot) {
      lon.set(lon.at, between(-420, speed.lon, 420))
      lat.set(lat.at, between(-160, speed.lat, 160))
    },
    /**
     * Goes on for a moment and answers whether it still turns. `life` is how much it moves of its own accord, from 0 to 1:
     * a drift with the earth, or a sway while it holds a place.
     */
    step(seconds: number, life: number): boolean {
      time += seconds * life
      if (aim) {
        const to = lon.at + shortest(aim.lon - lon.at)
        guideLon.follow(to + 1.4 * sin(time * 0.55), strength, seconds)
        guideLat.follow(aim.lat + 0.7 * sin(time * 0.37), strength, seconds)
        lon.follow(guideLon.at, strength * 1.7, seconds)
        lat.follow(guideLat.at, strength * 1.7, seconds)
      } else {
        lon.roll(seconds)
        lat.roll(seconds)
        lon.set(lon.at - 2.6 * life * seconds, lon.speed)
        lat.set(between(-steep, lat.at, steep), lat.speed)
        guideLon.set(lon.at, lon.speed)
        guideLat.set(lat.at, lat.speed)
      }
      return abs(lon.speed) + abs(lat.speed) > 0.02
    },
  }
}
