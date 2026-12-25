import { t } from '@flugpost/app/language'
import { isMail } from '@flugpost/core/mail/privacy'
import { readRoute } from '../app/router.ts'
import { ask } from './phone-native.ts'

const news = ['playing', 'pause', 'seeked', 'ratechange', 'durationchange', 'ended']

/**
 * A podcast or a video plays in the page itself. Android silences an app that nobody sees, unless it shows what it plays
 * and has buttons for it, see Sound.kt.
 */
export function showPlayers(report: (error: unknown) => void): void {
  let now: HTMLMediaElement | undefined
  let title = ''
  const tell = () => {
    if (!now) return
    const { paused, currentTime, duration, playbackRate, ended, isConnected } = now
    ask('sound', {
      title,
      isPaused: paused,
      // An article that was closed takes its player along.
      isOver: ended || !isConnected,
      at: Math.round(currentTime * 1000),
      length: Number.isFinite(duration) ? Math.round(duration * 1000) : 0,
      rate: playbackRate,
    }).catch(report)
  }
  const hear = ({ target }: Event) => {
    if (target === now) tell()
  }
  const begin = ({ target }: Event) => {
    if (!(target instanceof HTMLMediaElement) || target === now) return
    now?.pause()
    now = target
    const { article = '' } = readRoute()
    const name = target.closest('.reader')?.querySelector('.reader-title')?.textContent
    // The lock screen and the display of a car show this to everyone.
    title = (isMail(article) ? t('Email') : name) || document.title
    // Out of the page, nothing reaches the document any more.
    for (const type of news) target.addEventListener(type, hear)
  }
  document.addEventListener('play', begin, true)
  addEventListener('sound', (event) => {
    const { act, at } = JSON.parse((event as CustomEvent<string>).detail) as {
      act: 'play' | 'pause' | 'on' | 'back' | 'go'
      at: number
    }
    if (!now?.isConnected) return tell()
    if (act === 'play') void now.play().catch(report)
    else if (act === 'pause') now.pause()
    else now.currentTime = act === 'go' ? at / 1000 : now.currentTime + (act === 'on' ? 30 : -15)
  })
}
