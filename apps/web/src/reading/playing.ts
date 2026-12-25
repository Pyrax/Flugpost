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

/** Players that go on once there is a connection. Only the Android app waits for one, see client/players.ts. */
export const waiting = new WeakSet<HTMLMediaElement>()

/**
 * The whole article, a version by AI and the original each bring a player of their own. The next one goes on from the
 * same second when it takes the place of one that plays, and otherwise it only stays at that second.
 */
export function keepPlace(player: HTMLMediaElement | null) {
  if (!player) return
  const last = kept.get(player.src)
  if (last && player.paused && player.currentTime === 0) {
    player.currentTime = last.at
    // Loading the file anew goes back to the default.
    player.defaultPlaybackRate = player.playbackRate = last.rate
    player.volume = last.volume
    player.muted = last.muted
    if (last.goesOn) player.play().catch(() => {})
    last.goesOn = false
  }
  return () => {
    const { src, ended, currentTime, playbackRate: rate, volume, muted } = player
    const goesOn = !player.paused || waiting.has(player)
    if (!currentTime && !goesOn) return void kept.delete(src)
    const next = { at: ended ? 0 : currentTime, rate, volume, muted, goesOn }
    kept.set(src, next)
    // React exchanges both in one go. After that, the article was closed.
    queueMicrotask(() => {
      next.goesOn = false
      // Browsers would keep it for the media keys, and whoever wants to go on with their music would start a podcast that
      // nothing on the screen can stop. Without an address, they forget it. In the Android app, players.ts does this.
      if (!androidShell && !player.isConnected) player.src = ''
    })
  }
}
