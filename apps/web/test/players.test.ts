import { setNap, timer } from '@flugpost/app/sleep'
import { toasts } from '@flugpost/app/toast'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { showPlayers } from '../src/client/players.ts'
import { keepPlace } from '../src/reading/playing.ts'

interface News {
  at: number
  isPaused: boolean
  isWaiting: boolean
  isHeard: boolean
}
const told = vi.hoisted(() => [] as News[])
vi.mock('../src/client/phone-native.ts', () => ({
  ask: async (_: string, news: News) => void told.push(news),
}))
vi.mock('../src/app/router.ts', () => ({ readRoute: () => ({}) }))
vi.mock('../src/app/shell.ts', () => ({}))

/** As much of a player as the web view shows of it. */
class Player extends EventTarget {
  NETWORK_NO_SOURCE = 3
  networkState = 1
  src = 'https://a.example/1.mp3'
  isConnected = true
  paused = true
  currentTime = 0
  duration = 300
  error: { code: number } | null = null
  closest() {}
  load() {
    this.error = null
    this.currentTime = 0
  }
  async play() {
    if (!this.paused) return
    this.paused = false
    this.tell('play')
  }
  pause() {
    this.paused = true
    this.tell('pause')
  }
  setAttribute() {
    this.networkState = 1
    this.load()
  }
  fail(code: number) {
    this.networkState = code === 4 ? 3 : 1
    this.error = { code }
    this.paused = true
    this.tell('error')
    this.tell('pause')
  }
  /** The document hears it first, as in a page. */
  tell(type: string) {
    const event = new Event(type)
    Object.defineProperty(event, 'target', { value: this })
    document.dispatchEvent(event)
    this.dispatchEvent(new Event(type))
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  const page = new EventTarget()
  vi.stubGlobal(
    'document',
    Object.assign(new EventTarget(), { title: 'Flugpost', querySelectorAll: () => [] }),
  )
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page))
  vi.stubGlobal('dispatchEvent', page.dispatchEvent.bind(page))
  vi.stubGlobal('navigator', { onLine: true, language: 'en' })
  vi.stubGlobal('MediaError', { MEDIA_ERR_NETWORK: 2 })
  vi.stubGlobal('HTMLMediaElement', Player)
  vi.stubGlobal('HTMLVideoElement', class {})
  vi.stubGlobal(
    'MutationObserver',
    class {
      observe() {}
    },
  )
  showPlayers((error) => expect(error).toBeUndefined())
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** A podcast that has lost its connection at a place. */
function broken(place: number) {
  const player = new Player()
  void player.play()
  player.tell('playing')
  player.currentTime = place
  player.fail(2)
  expect(told.at(-1)).toMatchObject({ at: place * 1000, isPaused: false, isWaiting: true })
  return player
}

test('a podcast goes on where it stopped, also after a tap on its own button', () => {
  const player = broken(40)
  dispatchEvent(new Event('online'))
  expect(player).toMatchObject({ paused: false, currentTime: 40 })
  const other = broken(50)
  other.load()
  void other.play()
  expect(other).toMatchObject({ paused: false, currentTime: 50 })
})

test('a podcast that was paused after a gap stays silent', () => {
  const player = broken(40)
  dispatchEvent(new Event('online'))
  player.tell('playing')
  player.pause()
  vi.advanceTimersByTime(60_000)
  expect(player.paused).toBe(true)
  expect(told.at(-1)).toMatchObject({ isPaused: true, isWaiting: false })
})

test('a podcast that fails after a pause keeps its place and its button', () => {
  const player = new Player()
  void player.play()
  player.tell('playing')
  player.currentTime = 90
  player.pause()
  player.fail(4)
  expect(player).toMatchObject({ networkState: 1, currentTime: 90 })
  player.load()
  void player.play()
  expect(player).toMatchObject({ paused: false, currentTime: 90 })
})

test('a podcast that waits for a connection stays silent once the sleep timer is over', () => {
  const player = new Player()
  keepPlace(player as unknown as HTMLMediaElement)
  void player.play()
  player.tell('playing')
  setNap(15)
  vi.advanceTimersByTime(15 * 60_000 - 5000)
  player.currentTime = 90
  player.fail(2)
  expect(told.at(-1)).toMatchObject({ isWaiting: true })
  vi.advanceTimersByTime(6000)
  expect(timer.get()).toBeUndefined()
  expect(told.at(-1)).toMatchObject({ isPaused: true, isWaiting: false })
  dispatchEvent(new Event('online'))
  vi.advanceTimersByTime(60_000)
  expect(player.paused).toBe(true)
})

test('a podcast that was started without a connection plays as soon as there is one', () => {
  vi.stubGlobal('navigator', { onLine: false, language: 'en' })
  const player = new Player()
  void player.play()
  player.fail(4)
  // The web view would switch off its button.
  expect(player.networkState).not.toBe(3)
  expect(toasts.get().at(-1)?.text).toBe('It plays as soon as there is a connection.')
  // It gives way to a voice while it waits, also as a film.
  expect(told.at(-1)).toMatchObject({ isWaiting: true, isHeard: true })
  // Whoever taps again after the message has left gets an answer, too.
  vi.advanceTimersByTime(9000)
  expect(toasts.get()).toEqual([])
  void player.play()
  player.fail(4)
  expect(toasts.get().at(-1)?.text).toBe('It plays as soon as there is a connection.')
  vi.advanceTimersByTime(15_000)
  expect(player.paused).toBe(false)
  // After five minutes it is over, and the button is there again.
  for (let round = 2; round < 20; round++) {
    player.fail(4)
    vi.advanceTimersByTime(15_000)
    expect(player.paused).toBe(false)
  }
  player.fail(4)
  expect(player).toMatchObject({ paused: true, networkState: 1 })
  expect(toasts.get().at(-1)?.text).toBe('This cannot be played right now.')
  vi.advanceTimersByTime(60_000)
  expect(player.paused).toBe(true)
})
