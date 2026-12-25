import { forgetOldTimer, lookAtTimer, type Nap, onNap, setNap, timer } from '@flugpost/app/sleep'
import { androidShell } from '../app/shell.ts'

interface Kept {
  at: number
  rate: number
  volume: number
  muted: boolean
  goesOn: boolean
}

/** Where someone was in a sound or a film whose text is no longer there, by its address. */
const kept = new Map<string, Kept>()

/**
 * Players that go on once there is a connection, and how to stop them. Only the Android app waits for one, see
 * client/players.ts.
 */
export const waiting = new WeakMap<HTMLMediaElement, () => void>()

/** The same places for the next start of the app, in seconds. What was heard last is at the end. */
const key = 'flugpost:heard'
const most = 50
/** So close to the beginning or the end, the next time begins anew. */
const edge = 10

function readPlaces(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}')
  } catch {
    return {}
  }
}

/** Where a sound that is not playing yet will go on. */
export const placeOf = (src: string) => kept.get(src)?.at ?? readPlaces()[src] ?? 0

/** Nobody misses their place in a short sound, and falls asleep during it. */
export const isEpisode = ({ duration }: HTMLMediaElement) => duration > 180
const isOver = (player: HTMLMediaElement) =>
  player.ended || (isEpisode(player) && player.duration - player.currentTime < edge)

let writtenAt = 0
function writePlace(player: HTMLMediaElement): void {
  const { src, currentTime, duration } = player
  // A radio station goes on without anyone.
  if (!isEpisode(player) || !Number.isFinite(duration)) return
  writtenAt = Date.now()
  // Another window may have written since.
  const places = readPlaces()
  delete places[src]
  if (currentTime > edge && !isOver(player)) places[src] = Math.floor(currentTime)
  try {
    localStorage.setItem(
      key,
      JSON.stringify(Object.fromEntries(Object.entries(places).slice(-most))),
    )
  } catch {}
}

/** What was heard last, with the volume that it had before it got quieter. */
let last: { player: HTMLMediaElement; volume?: number } | undefined

/** How long it gets quieter before the sleep timer stops it. */
const fading = 10_000

const endOf = ({ duration, currentTime, playbackRate }: HTMLMediaElement) =>
  Date.now() + ((duration - currentTime) / playbackRate) * 1000

/** Everything falls silent after some minutes, or at the end of this one. */
export const napAfter = (player: HTMLMediaElement, nap?: Nap) =>
  nap === 'end' ? setNap(nap, endOf(player)) : setNap(nap)

function louder(): void {
  if (last?.volume !== undefined) last.player.volume = last.volume
  if (last) last.volume = undefined
}
timer.subscribe(louder)

onNap((left) => {
  if (!last) return false
  const { player } = last
  const stopWaiting = waiting.get(player)
  const { nap, at = 0 } = timer.get() ?? {}
  // Its article was closed, or now a radio station plays.
  if (nap === 'end' && (!player.isConnected || player.duration === Infinity)) setNap()
  // It was paused or moved, or plays at another speed.
  else if (nap === 'end' && Math.abs(endOf(player) - at) > 2000) setNap(nap, endOf(player))
  if (player.paused && !stopWaiting) return false
  if (left <= 0 && nap !== 'end') {
    stopWaiting?.()
    // In a browser on a phone, two can be heard at once.
    for (const one of document.querySelectorAll<HTMLMediaElement>('audio, video')) one.pause()
    louder()
    return false
  }
  if (left < fading) {
    last.volume ??= player.volume
    player.volume = last.volume * Math.max(0, left / fading)
  } else louder()
  return true
})

/** A page that nobody sees still hears how far a sound is. */
function listenTo(player: HTMLMediaElement): void {
  player.addEventListener('play', () => {
    if (last?.player !== player) {
      louder()
      last = { player }
    }
    forgetOldTimer()
  })
  for (const type of ['timeupdate', 'pause', 'seeked', 'ended'])
    player.addEventListener(type, () => {
      if (type !== 'timeupdate' || Date.now() - writtenAt > 5000) writePlace(player)
      if (player === last?.player) lookAtTimer()
    })
}

/**
 * The whole article, a version by AI and the original each bring a player of their own. The next one goes on from the
 * same second when it takes the place of one that plays, and otherwise it only stays at that second.
 */
export function keepPlace(player: HTMLMediaElement | null) {
  if (!player) return
  listenTo(player)
  const before = kept.get(player.src)
  const at = placeOf(player.src)
  if (player.paused && player.currentTime === 0) {
    if (at) {
      player.currentTime = at
      // WebKit does not remember it before it knows the file.
      const go = () => {
        if (player.currentTime < 1) player.currentTime = at
      }
      player.addEventListener('loadedmetadata', go, { once: true })
    }
    if (before) goOnAs(player, before)
  }
  return () => {
    const { src, currentTime, playbackRate: rate, muted } = player
    const goesOn = !player.paused || waiting.has(player)
    writePlace(player)
    if (!currentTime && !goesOn) return void kept.delete(src)
    const volume = (last?.player === player && last.volume) || player.volume
    const next = { at: currentTime, rate, volume, muted, goesOn }
    kept.set(src, next)
    // React exchanges both in one go. After that, the article was closed.
    queueMicrotask(() => {
      next.goesOn = false
      if (isOver(player)) next.at = 0
      // Browsers would keep it for the media keys, and whoever wants to go on with their music would start a podcast that
      // nothing on the screen can stop. Without an address, they forget it. In the Android app, players.ts does this.
      if (!androidShell && !player.isConnected) player.src = ''
    })
  }
}

function goOnAs(player: HTMLMediaElement, last: Kept): void {
  // Loading the file anew goes back to the default.
  player.defaultPlaybackRate = player.playbackRate = last.rate
  player.volume = last.volume
  player.muted = last.muted
  if (last.goesOn) player.play().catch(() => {})
  last.goesOn = false
}
