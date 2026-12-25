import { afterEach, beforeEach, expect, test, vi } from 'vitest'

vi.mock('react', () => ({ useSyncExternalStore: (_: unknown, get: () => unknown) => get() }))

const website = 'https://a.example/'
/** What a request for a picture meets: nothing gets through, no picture is there, or it never ends. */
let network: 'works' | 'tunnel' | 'silent'
let missing: string[]
let asked: string[]

class Picture {
  onload?: () => void
  onerror?: () => void
  set src(address: string) {
    if (!address) return
    asked.push(address.replace(website, ''))
    if (network === 'silent') return
    const isHere = network === 'works' && !missing.includes(address)
    setTimeout(() => (isHere ? this.onload?.() : this.onerror?.()), isHere ? 200 : 50)
  }
}

const page = Object.assign(new EventTarget(), { hidden: false })
let app: typeof import('../src/app/lost.ts')
let isLost: typeof app.useLost

const a = `${website}a`
const b = `${website}b`
const gone = `${website}gone`
const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1000)
const show = (isShown: boolean) => {
  page.hidden = !isShown
  page.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-25T12:00:00Z') })
  network = 'tunnel'
  missing = [gone]
  asked = []
  page.hidden = false
  const windowEvents = new EventTarget()
  vi.stubGlobal('Image', Picture)
  vi.stubGlobal('document', page)
  vi.stubGlobal('addEventListener', windowEvents.addEventListener.bind(windowEvents))
  vi.stubGlobal('dispatchEvent', windowEvents.dispatchEvent.bind(windowEvents))
  vi.resetModules()
  app = await import('../src/app/lost.ts')
  isLost = app.useLost
})
afterEach(() => {
  // The page outlives each test, and an app that listens to it must not ask for anything in the next one.
  show(false)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('a photo that was lost in a tunnel comes back without a word from the browser', async () => {
  app.lose(a)
  expect(isLost(a)).toBe(true)
  await seconds(60)
  expect(isLost(a)).toBe(true)
  const tries = asked.length
  network = 'works'
  await seconds(40)
  expect(isLost(a)).toBe(false)
  expect(asked.length).toBe(tries + 1)
  await seconds(3600)
  expect(asked.length).toBe(tries + 1)
})

test('one photo that is there again brings all others, but not the one that is missing', async () => {
  const many = Array.from({ length: 40 }, (_, index) => `${website}${index}`)
  for (const address of [...many, gone]) app.lose(address)
  network = 'works'
  await seconds(6)
  expect(asked).toEqual(['gone', '39', '38'])
  expect(many.filter(isLost)).toEqual([])
  expect(isLost(gone)).toBe(true)
})

test('a photo that does not exist is asked for less and less, and keeps no other one waiting', async () => {
  network = 'works'
  app.lose(gone)
  await seconds(3600)
  expect(asked.length).toBeLessThan(17)
  await seconds(23 * 3600)
  expect(asked.length).toBeLessThan(25)
  app.lose(a)
  await seconds(6)
  expect(isLost(a)).toBe(false)
  expect(isLost(gone)).toBe(true)
})

test('a few that do not exist do not stand in the way of the others', async () => {
  const none = [1, 2, 3, 4].map((index) => `${website}none${index}`)
  missing = none
  app.lose(a)
  for (const address of none) app.lose(address)
  network = 'works'
  await seconds(15)
  expect(isLost(a)).toBe(false)
})

test('a photo that fails again after each try is not asked for all the time', async () => {
  network = 'works'
  app.lose(a)
  for (let second = 0; second < 600; second++) {
    await seconds(1)
    if (!isLost(a)) app.lose(a)
  }
  expect(asked.length).toBeLessThan(15)
})

test('it does not wait when the connection is back, another photo came, or someone returns', async () => {
  for (const tell of [
    () => dispatchEvent(new Event('online')),
    () => app.mayBeBack(),
    () => {
      show(false)
      show(true)
    },
  ]) {
    network = 'tunnel'
    app.lose(a)
    // The last try was at 118 seconds, and the next one is at 178.
    await seconds(155)
    network = 'works'
    expect(isLost(a)).toBe(true)
    tell()
    await seconds(1)
    expect(isLost(a)).toBe(false)
    dispatchEvent(new Event('online'))
  }
})

test('nothing is asked for while nobody sees the app', async () => {
  app.lose(a)
  show(false)
  await seconds(3600)
  app.mayBeBack()
  await seconds(60)
  expect(asked).toEqual([])
  network = 'works'
  show(true)
  await seconds(1)
  expect(isLost(a)).toBe(false)
})

test('a request that never ends does not hold up the next one', async () => {
  network = 'silent'
  app.lose(a)
  await seconds(10)
  network = 'works'
  await seconds(20)
  expect(isLost(a)).toBe(false)
})

test('an old try that ends late takes away nothing that is there again', async () => {
  network = 'silent'
  app.lose(a)
  app.lose(b)
  await seconds(6)
  network = 'works'
  dispatchEvent(new Event('online'))
  await seconds(1)
  expect([isLost(a), isLost(b)]).toEqual([false, false])
  await seconds(60)
  expect([isLost(a), isLost(b)]).toEqual([false, false])
  expect(isLost(null)).toBe(false)
})
