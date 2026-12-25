import { setNap, timer } from '@flugpost/app/sleep'
import { afterAll, beforeEach, expect, test, vi } from 'vitest'
import { keepPlace, napAfter, placeOf } from '../src/reading/playing.ts'

vi.mock('../src/app/shell.ts', () => ({ androidShell: undefined }))

const minute = 60_000
const saved = new Map<string, string>()

/** An hour of sound that plays as the clock goes on, and tells as much as a browser does. */
class Sound extends EventTarget {
  paused = true
  ended = false
  muted = false
  volume = 1
  playbackRate = 1
  defaultPlaybackRate = 1
  isConnected = true
  currentTime = 0
  duration = Number.NaN
  timer: ReturnType<typeof setInterval> | undefined
  constructor(public src: string) {
    super()
  }
  async play() {
    this.duration = 3600
    this.paused = false
    this.tell('play')
    this.timer = setInterval(() => {
      this.currentTime += 0.25 * this.playbackRate
      if (this.currentTime < this.duration) return this.tell('timeupdate')
      this.ended = true
      this.pause()
      this.tell('ended')
    }, 250)
  }
  pause() {
    clearInterval(this.timer)
    if (this.paused) return
    this.paused = true
    this.tell('pause')
  }
  tell(type: string) {
    this.dispatchEvent(new Event(type))
  }
}

vi.useFakeTimers()
const all: Sound[] = []
vi.stubGlobal('document', { querySelectorAll: () => all })
vi.stubGlobal('localStorage', {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
})
afterAll(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  setNap()
  saved.clear()
})

/** Opens an article with this episode, and says how to close it again. */
function open(name: string) {
  const sound = new Sound(`https://a.example/${name}.mp3`)
  all.push(sound)
  const close = keepPlace(sound as unknown as HTMLMediaElement)
  return {
    sound,
    close() {
      sound.pause()
      close?.()
    },
  }
}
const places = () => JSON.parse(saved.get('flugpost:heard') ?? '{}')

test('an episode goes on where it was after the app was closed', () => {
  const { sound } = open('one')
  void sound.play()
  vi.advanceTimersByTime(20 * minute)
  // Android ends the app without a word.
  sound.pause = () => {}
  clearInterval(sound.timer)
  const kept = places()['https://a.example/one.mp3']
  expect(kept).toBeGreaterThan(1190)
  expect(placeOf(sound.src)).toBe(kept)
  expect(open('one').sound.currentTime).toBe(kept)
  expect(open('another').sound.currentTime).toBe(0)
})

test('the place is forgotten at the end, and after fifty others', () => {
  const { sound, close } = open('heard')
  void sound.play()
  sound.currentTime = 3500
  vi.advanceTimersByTime(minute)
  expect(places()).toHaveProperty([sound.src])
  vi.advanceTimersByTime(minute)
  expect(sound.ended).toBe(true)
  expect(places()).toEqual({})
  close()
  for (let at = 0; at < 51; at++) {
    const { sound, close } = open(`many-${at}`)
    void sound.play()
    vi.advanceTimersByTime(minute)
    close()
  }
  expect(Object.keys(places())).toHaveLength(50)
  expect(places()).not.toHaveProperty(['https://a.example/many-0.mp3'])
  expect(places()).toHaveProperty(['https://a.example/many-50.mp3'])
})

test('the timer makes a sound quieter, stops it and keeps its place', () => {
  const { sound, close } = open('night')
  sound.volume = 0.8
  void sound.play()
  setNap(15)
  vi.advanceTimersByTime(15 * minute - 11_000)
  expect(sound).toMatchObject({ paused: false, volume: 0.8 })
  vi.advanceTimersByTime(6000)
  expect(sound.volume).toBeGreaterThan(0.3)
  expect(sound.volume).toBeLessThan(0.5)
  vi.advanceTimersByTime(6000)
  expect(sound).toMatchObject({ paused: true, volume: 0.8 })
  expect(timer.get()).toBeUndefined()
  expect(places()[sound.src]).toBeGreaterThan(898)

  // Someone switches it off while it is getting quieter.
  void sound.play()
  setNap(15)
  vi.advanceTimersByTime(15 * minute - 3000)
  expect(sound.volume).toBeLessThan(0.3)
  setNap()
  expect(sound.volume).toBe(0.8)
  vi.advanceTimersByTime(minute)
  expect(sound).toMatchObject({ paused: false, volume: 0.8 })
  close()
})

test('the end of an episode moves with its speed and with a pause, and leaves with it', () => {
  const { sound, close } = open('end')
  const player = sound as unknown as HTMLMediaElement
  void sound.play()
  napAfter(player, 'end')
  const left = () => Math.round(((timer.get()?.at ?? 0) - Date.now()) / minute)
  expect(left()).toBe(60)
  sound.playbackRate = 2
  vi.advanceTimersByTime(2000)
  expect(left()).toBe(30)
  sound.pause()
  vi.advanceTimersByTime(100 * minute)
  expect(left()).toBe(30)
  sound.currentTime = 3580
  void sound.play()
  vi.advanceTimersByTime(8000)
  expect(sound.volume).toBeLessThan(0.3)
  vi.advanceTimersByTime(4000)
  expect(sound).toMatchObject({ ended: true, volume: 1 })
  expect(timer.get()).toBeUndefined()

  napAfter(player, 'end')
  close()
  sound.isConnected = false
  vi.advanceTimersByTime(1000)
  expect(timer.get()).toBeUndefined()

  // Someone listens to a radio station instead, which has no end.
  const [before, radio] = [open('another').sound, open('radio').sound]
  void before.play()
  napAfter(before as unknown as HTMLMediaElement, 'end')
  before.pause()
  void radio.play()
  radio.duration = Number.POSITIVE_INFINITY
  vi.advanceTimersByTime(1000)
  expect(timer.get()).toBeUndefined()
  radio.pause()
})
