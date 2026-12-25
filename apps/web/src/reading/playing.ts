/**
 * When the whole article arrives while someone hears its podcast, the text with the player may give way to another one.
 * Then the new player goes on from the same second.
 */
const follow = ({ currentTarget }: Event) => {
  const last = currentTarget as HTMLMediaElement
  if (last.isConnected || last.ended) return
  const next = [...document.querySelectorAll<HTMLMediaElement>('.reader :is(audio, video)')].find(
    ({ src }) => src !== '' && src === last.src,
  )
  if (!next?.paused || !next.checkVisibility() || next.closest('.leaving')) return
  next.currentTime = last.currentTime
  next.playbackRate = last.playbackRate
  next.play().catch(() => {})
}

export const keepPlaying = () =>
  document.addEventListener(
    'play',
    // The browser pauses a player that leaves the page, and that event no longer reaches the document.
    ({ target }) => target instanceof HTMLMediaElement && target.addEventListener('pause', follow),
    true,
  )
