import { knownArticle } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { pause, skip, speech } from '@flugpost/app/speech'
import { isMail } from '@flugpost/core/mail/privacy'
import { readRoute } from './router.ts'

/** Ten seconds without a sound. Chrome shows nothing that is shorter than five. */
function silence(): string {
  const head =
    'RIFF\xa4\x38\x01\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x40\x1f\0\0\x01\0\x08\0data\x80\x38\x01\0'
  const bytes = new Uint8Array(80_044).fill(128)
  bytes.set(Uint8Array.from(head, (sign) => sign.charCodeAt(0)))
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
}

/**
 * Tells a computer what is heard: a podcast, a film or a text that is read aloud. The keys of the keyboard and of
 * headphones then work for it, also while the window is out of sight, and one falls silent for the other. On Android,
 * players.ts and Voice.kt do this.
 */
export function showPlaying(): void {
  const { mediaSession } = navigator
  const quiet = silence()
  /** The system does not count a voice as something that plays, so a silent sound goes along with it. */
  let voice: HTMLAudioElement | undefined
  let now: HTMLMediaElement | undefined

  const show = (player: HTMLMediaElement, id = '', title?: string) => {
    if (now !== player) now?.pause()
    now = player
    // Some systems show this while they are locked.
    const isSecret = isMail(id)
    const article = isSecret ? undefined : knownArticle(id)
    mediaSession.metadata = new MediaMetadata({
      title: isSecret ? t('Email') : (title ?? article?.title ?? document.title),
      artist: article?.feedTitle ?? 'Flugpost',
    })
  }
  const go = (isPaused: boolean) => () => {
    if (voice && now === voice) pause(isPaused)
    else if (isPaused) now?.pause()
    else now?.play().catch(() => {})
  }
  const step = (by: number) => () => {
    if (voice && now === voice) skip(by)
    else if (now) now.currentTime += by > 0 ? 30 : -15
  }
  mediaSession.setActionHandler('play', go(false))
  mediaSession.setActionHandler('pause', go(true))
  // By itself, it would only end the silent sound, and the voice would talk on.
  mediaSession.setActionHandler('stop', go(true))
  mediaSession.setActionHandler('previoustrack', step(-1))
  mediaSession.setActionHandler('nexttrack', step(1))

  document.addEventListener(
    'play',
    ({ target }) => {
      if (!(target instanceof HTMLMediaElement)) return
      if (speech.get()?.isPaused === false) pause(true)
      show(target, readRoute().article)
    },
    true,
  )
  speech.subscribe(() => {
    const reading = speech.get()
    if (!reading) {
      // Without an address, the browser forgets it, and the keys are free for other programs.
      if (voice) voice.src = ''
      voice = undefined
      return
    }
    if (reading.isPaused) return voice?.pause()
    voice ??= Object.assign(new Audio(quiet), { loop: true })
    show(voice, reading.place.article, reading.title)
    voice.play().catch(() => {})
  })
}
