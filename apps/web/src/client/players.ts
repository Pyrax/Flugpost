import { t } from '@flugpost/app/language'
import { settle, toast } from '@flugpost/app/toast'
import { isMail } from '@flugpost/core/mail/privacy'
import { readRoute } from '../app/router.ts'
import { androidShell } from '../app/shell.ts'
import { waiting } from '../reading/playing.ts'
import { ask } from './phone-native.ts'

/** What messages about a player are about, so that they leave once it plays. */
const sound = 'sound'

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

interface Sound {
  player: HTMLMediaElement
  tell: () => void
  play: () => void
  rest: () => void
  /** Seconds from the beginning, or from where it is. */
  go: (to: number) => void
  skip: (by: number) => void
}

/** What the web view does not know about a player: whether someone wants to hear it, and where it was before a gap. */
function follow(player: HTMLMediaElement, title: string, report: (error: unknown) => void): Sound {
  /** Someone wants to hear it, also while there is no connection. */
  let isWanted = false
  /** How often it has failed since it was heard last. */
  let tries = 0
  /** Whoever tapped Play, or was listening, does not know yet that it waits. */
  let isNews = false
  /** Where it goes on after a gap. Whoever loads the file anew, such as the button of the player, forgets it. */
  let place: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const tell = () => {
    const { paused, duration, currentTime, playbackRate, ended, isConnected } = player
    ask('sound', {
      title,
      isPaused: paused && !isWanted,
      isWaiting: isWanted && tries > 0,
      // An article that was closed takes its player along.
      isOver: ended || !isConnected || isFilm(player),
      // A film that waits for a connection would go on beside a voice, too.
      isHeard: isWanted && isConnected,
      at: Math.round((place ?? currentTime) * 1000),
      length: Number.isFinite(duration) ? Math.round(duration * 1000) : 0,
      rate: playbackRate,
    }).catch(report)
  }
  const stopWaiting = () => {
    clearTimeout(timer)
    timer = undefined
    waiting.delete(player)
  }
  const rest = () => {
    isWanted = false
    stopWaiting()
    settle(sound)
    player.pause()
  }
  const goBack = () => {
    if (place !== undefined && player.currentTime !== place) player.currentTime = place
  }
  const goOn = () => {
    stopWaiting()
    if (player.error) player.load()
    goBack()
    // What goes wrong here comes as an event too.
    player.play().catch(() => {})
  }
  const tryLater = ({ code }: MediaError) => {
    stopWaiting()
    // Once something has come, it says that the network was at fault, and otherwise only that nothing came.
    const isCutOff = code === MediaError.MEDIA_ERR_NETWORK || !navigator.onLine
    isWanted = tries < patience && (tries > 0 || isCutOff)
    if (!isWanted) toast(t('This cannot be played right now.'), { tone: 'error', of: sound })
    else if (isNews)
      toast(t('It plays as soon as there is a connection.'), { tone: 'error', of: sound })
    isNews = false
    tries = isWanted ? tries + 1 : 0
    if (isWanted) {
      waiting.set(player, () => {
        rest()
        tell()
      })
      timer = setTimeout(goOn, pause)
    }
  }
  const fail = () => {
    if (!player.error) return
    // It can also fail after a pause, for example when someone moves it without a connection.
    place ??= player.currentTime
    if (isWanted) tryLater(player.error)
    // The web view switches off the button of a player that got nothing. With its address anew, it can be used again.
    if (player.networkState === player.NETWORK_NO_SOURCE) {
      player.setAttribute('src', player.src)
      goBack()
    }
  }
  const hear = ({ type }: Event) => {
    if (type === 'play') {
      isNews ||= !isWanted || timer !== undefined
      isWanted = true
      stopWaiting()
      goBack()
    }
    if (type === 'playing') {
      tries = 0
      isNews = true
      place = undefined
      settle(sound)
    }
    // After an error, the web view pauses it by itself.
    if (type === 'pause' && !player.error && !timer) isWanted = false
    if (type === 'error') fail()
    if (now?.player === player && player.isConnected) tell()
  }
  // Out of the page, nothing reaches the document any more.
  for (const type of news) player.addEventListener(type, hear)
  player.addEventListener('seeking', () => {
    if (place !== undefined) place = player.currentTime
  })
  const go = (to: number) => {
    if (place === undefined) player.currentTime = to
    else {
      place = Math.max(0, to)
      tell()
    }
  }
  return {
    player,
    tell,
    play() {
      isWanted = true
      goOn()
    },
    rest,
    go,
    skip: (by) => go((place ?? player.currentTime) + by),
  }
}

/** What was heard last. */
let now: Sound | undefined

/**
 * A podcast plays in the page itself. Android silences an app that nobody sees, unless it shows what it plays and has
 * buttons for it, see Sound.kt.
 */
export function showPlayers(report: (error: unknown) => void): void {
  const known = new WeakMap<HTMLMediaElement, Sound>()
  const leaving = new MutationObserver(() => {
    const last = now
    if (!last || last.player.isConnected) return
    leaving.disconnect()
    last.rest()
    // In another version of the text, the next player goes on at once. Android must not end anything before that, because
    // it lets no app begin anew while the screen is off.
    setTimeout(() => {
      if (now !== last) return
      last.tell()
      now = undefined
    }, 200)
  })
  const begin = ({ target }: Event) => {
    if (!(target instanceof HTMLMediaElement) || target === now?.player) return
    const last = now
    const { article = '' } = readRoute()
    const name = target.closest('.reader')?.querySelector('.reader-title')?.textContent
    // The lock screen and the display of a car show this to everyone.
    const title = (isMail(article) ? t('Email') : name) || document.title
    now = known.get(target) ?? follow(target, title, report)
    known.set(target, now)
    last?.rest()
    leaving.observe(document.body, { childList: true, subtree: true })
  }
  document.addEventListener('play', begin, true)
  addEventListener('online', () => {
    if (now && waiting.has(now.player)) now.play()
  })
  addEventListener('sound', (event) => {
    const { act, at } = JSON.parse((event as CustomEvent<string>).detail) as {
      act: 'play' | 'pause' | 'on' | 'back' | 'go'
      at: number
    }
    if (act === 'play') now?.play()
    else if (act === 'go') now?.go(at / 1000)
    else if (act === 'on') now?.skip(30)
    else if (act === 'back') now?.skip(-15)
    else {
      now?.rest()
      now?.tell()
    }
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
