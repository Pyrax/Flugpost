import { t } from '@flugpost/app/language'
import { isMail } from '@flugpost/core/mail/privacy'
import { readRoute } from '../app/router.ts'
import { androidShell } from '../app/shell.ts'
import { ask } from './phone-native.ts'

const news = [
  'play',
  'playing',
  'pause',
  'seeked',
  'ratechange',
  'durationchange',
  'error',
  'ended',
] as const

/** A tunnel or a lift. The web view itself gives up after half a minute. */
const pause = 15_000
const patience = 20

/** The web view stops a film that nobody sees, so no button could help there. A podcast can come in the same tag. */
const isFilm = (player: HTMLMediaElement) =>
  player instanceof HTMLVideoElement && (player.videoWidth > 0 || player.readyState === 0)

/**
 * A podcast plays in the page itself. Android silences an app that nobody sees, unless it shows what it plays and has
 * buttons for it, see Sound.kt.
 */
export function showPlayers(report: (error: unknown) => void): void {
  let now: HTMLMediaElement | undefined
  let title = ''
  /** Someone wants to hear it, also while there is no connection. */
  let isWanted = false
  let tries = 0
  /** Where it stopped before the first of these tries. */
  let place = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const tell = () => {
    if (!now) return
    const { paused, duration, playbackRate, ended, isConnected } = now
    ask('sound', {
      title,
      isPaused: paused && !isWanted,
      isWaiting: isWanted && tries > 0,
      // An article that was closed takes its player along.
      isOver: ended || !isConnected || isFilm(now),
      at: Math.round((tries > 0 ? place : now.currentTime) * 1000),
      length: Number.isFinite(duration) ? Math.round(duration * 1000) : 0,
      rate: playbackRate,
    }).catch(report)
  }
  const goOn = () => {
    if (!now) return
    if (now.error) {
      now.load()
      if (tries > 0) now.currentTime = place
    }
    // What goes wrong here comes as an event too.
    now.play().catch(() => {})
  }
  const tryLater = () => {
    if (!now?.error || !isWanted) return
    // The first time it says that the network was at fault, and later only that nothing came.
    if (tries === 0) place = now.currentTime
    isWanted = tries < patience && (tries > 0 || now.error.code === MediaError.MEDIA_ERR_NETWORK)
    tries++
    clearTimeout(timer)
    if (isWanted) timer = setTimeout(goOn, pause)
  }
  const go = (to: number) => {
    if (tries > 0) place = Math.max(0, to)
    else if (now) now.currentTime = to
  }
  const hear = ({ target, type }: Event) => {
    if (target !== now || !now) return
    if (type === 'play') isWanted = true
    if (type === 'playing') tries = 0
    if (type === 'pause' && !now.error) isWanted = false
    if (type === 'error') tryLater()
    tell()
  }
  const leaving = new MutationObserver(() => {
    if (!now || now.isConnected) return
    tell()
    follow(undefined)
  })
  const follow = (next: HTMLMediaElement | undefined) => {
    clearTimeout(timer)
    leaving.disconnect()
    now = next
    isWanted = false
    tries = 0
    if (next) leaving.observe(document.body, { childList: true, subtree: true })
  }
  const begin = ({ target }: Event) => {
    if (!(target instanceof HTMLMediaElement) || target === now) return
    now?.pause()
    follow(target)
    const { article = '' } = readRoute()
    const name = target.closest('.reader')?.querySelector('.reader-title')?.textContent
    // The lock screen and the display of a car show this to everyone.
    title = (isMail(article) ? t('Email') : name) || document.title
    // Out of the page, nothing reaches the document any more.
    for (const type of news) target.addEventListener(type, hear)
  }
  document.addEventListener('play', begin, true)
  addEventListener('online', () => {
    if (now?.error && isWanted) goOn()
  })
  addEventListener('sound', (event) => {
    const { act, at } = JSON.parse((event as CustomEvent<string>).detail) as {
      act: 'play' | 'pause' | 'on' | 'back' | 'go'
      at: number
    }
    if (!now) return
    if (act === 'play') {
      isWanted = true
      goOn()
    } else if (act === 'pause') {
      isWanted = false
      clearTimeout(timer)
      now.pause()
      tell()
    } else if (act === 'go') go(at / 1000)
    else go((tries > 0 ? place : now.currentTime) + (act === 'on' ? 30 : -15))
  })
  hideWaking()
}

/** Android wakes a page that nobody sees now and then, see MainActivity.kt. For the app, nobody came back. */
function hideWaking() {
  let isWaking = false
  document.addEventListener(
    'visibilitychange',
    (event) => {
      if (!document.hidden) isWaking = androidShell?.isWaking() ?? false
      else if (isWaking) isWaking = false
      else return
      if (isWaking || document.hidden) event.stopImmediatePropagation()
    },
    true,
  )
}
