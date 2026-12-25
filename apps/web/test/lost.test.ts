import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const checks = vi.hoisted(() => new Set<() => void>())
vi.mock('react', () => ({ useSyncExternalStore: (_: unknown, get: () => unknown) => get() }))
vi.mock('react-dom', () => ({ flushSync: (change: () => void) => change() }))
vi.mock('@flugpost/app/lists', () => ({
  refreshing: { subscribe: (hear: () => void) => checks.add(hear) },
}))

const website = 'https://a.example/'
/** What a request meets: a good or a slow network, one where nothing gets through, or one that never says so. */
let network: 'works' | 'slow' | 'tunnel' | 'silent'
let gone: Set<string>
let asked: string[]

class Picture {
  onload?: () => void
  onerror?: () => void
  naturalWidth = 0
  timers: ReturnType<typeof setTimeout>[] = []
  set src(address: string) {
    for (const timer of this.timers) clearTimeout(timer)
    if (!address) return
    asked.push(address.replace(website, ''))
    const later = (ms: number, run: () => void) => this.timers.push(setTimeout(run, ms))
    if (network === 'tunnel' || (network !== 'silent' && gone.has(address)))
      later(50, () => this.onerror?.())
    else if (network !== 'silent') {
      const isSlow = network === 'slow'
      later(isSlow ? 3000 : 100, () => {
        this.naturalWidth = 640
      })
      later(isSlow ? 60_000 : 200, () => this.onload?.())
    }
  }
}

const page = Object.assign(new EventTarget(), { hidden: false })
let app: typeof import('../src/app/lost.ts')
let isLost: typeof app.useLost

const a = `${website}a`
const b = `${website}b`
const none = `${website}none`
const many = (name: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${website}${name}${index}`)
const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1000)
const show = (isShown: boolean) => {
  page.hidden = !isShown
  page.dispatchEvent(new Event('visibilitychange'))
}
/** How long the photo stays away from now on. */
async function untilFound(address: string, most = 3600): Promise<number> {
  for (let second = 0; second < most; second++) {
    if (!isLost(address)) return second
    await seconds(1)
  }
  return most
}

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-25T12:00:00Z') })
  network = 'tunnel'
  gone = new Set([none])
  asked = []
  page.hidden = false
  const windowEvents = new EventTarget()
  vi.stubGlobal('Image', Picture)
  vi.stubGlobal('CSS', { supports: () => true })
  vi.stubGlobal('document', page)
  vi.stubGlobal('addEventListener', windowEvents.addEventListener.bind(windowEvents))
  vi.stubGlobal('dispatchEvent', windowEvents.dispatchEvent.bind(windowEvents))
  vi.resetModules()
  checks.clear()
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
  await seconds(60)
  expect(isLost(a)).toBe(true)
  const tries = asked.length
  network = 'works'
  expect(await untilFound(a)).toBeLessThan(31)
  expect(asked.length).toBe(tries + 1)
  await seconds(3600)
  expect(asked.length).toBe(tries + 1)
  expect(isLost(null)).toBe(false)
})

test('one photo that is there again brings all others', async () => {
  const photos = many('photo', 100)
  for (const address of photos) app.lose(address)
  network = 'works'
  await seconds(6)
  expect(photos.filter(isLost)).toEqual([])
  expect(asked.length).toBe(12)
})

test('each tunnel of a ride begins anew', async () => {
  for (let tunnel = 0; tunnel < 8; tunnel++) {
    network = 'tunnel'
    app.lose(a)
    app.lose(none)
    await seconds(60)
    network = 'works'
    expect(await untilFound(a)).toBeLessThan(31)
    await seconds(600)
  }
})

test('a photo that does not exist is asked for less and less, also while others come', async () => {
  network = 'works'
  app.lose(none)
  await seconds(3600)
  expect(asked.length).toBeLessThan(17)
  await seconds(23 * 3600)
  expect(asked.length).toBeLessThan(25)

  network = 'tunnel'
  app.lose(none)
  app.lose(a)
  await seconds(2)
  network = 'works'
  await seconds(20)
  expect([isLost(a), isLost(none)]).toEqual([false, true])
  asked = []
  for (let second = 0; second < 3600; second += 10) {
    app.find(b)
    await seconds(10)
  }
  expect(asked.length).toBeLessThan(17)
})

test('photos that do not exist are asked for less and less without any tunnel too', async () => {
  const dead = many('dead', 40)
  gone = new Set(dead)
  network = 'works'
  for (const address of dead) app.lose(address)
  const hour = async () => {
    asked = []
    for (let second = 0; second < 3600; second += 10) {
      app.find(b)
      await seconds(10)
    }
    return asked.length / dead.length
  }
  expect(await hour()).toBeLessThan(60)
  expect(await hour()).toBeLessThan(20)
})

test('a photo that does not exist takes no room when the others come back', async () => {
  network = 'works'
  app.lose(none)
  await seconds(600)
  for (let tunnel = 0; tunnel < 5; tunnel++) {
    network = 'tunnel'
    app.lose(a)
    await seconds(10)
    network = 'works'
    for (let second = 0; second < 300; second++) {
      await seconds(1)
      expect(isLost(none)).toBe(true)
    }
    expect(isLost(a)).toBe(false)
  }
})

test('those that do not exist do not stand in the way of the others', async () => {
  const dead = many('dead', 30)
  gone = new Set(dead)
  network = 'works'
  for (const address of dead) app.lose(address)
  await seconds(600)
  network = 'tunnel'
  app.lose(a)
  await seconds(60)
  network = 'works'
  expect(await untilFound(a)).toBeLessThan(31)
})

test('a photo that fails in its place after each try is not asked for all the time', async () => {
  network = 'works'
  app.lose(a)
  for (let second = 0; second < 600; second++) {
    await seconds(1)
    if (!isLost(a)) app.lose(a)
  }
  expect(asked.length).toBeLessThan(15)
})

test('it does not wait when the connection is back, or when anything tells that it may be', async () => {
  const signs = [
    () => app.find(b),
    () => {
      show(false)
      show(true)
    },
    () => {
      for (const hear of checks) hear()
    },
  ]
  for (const tell of signs) {
    network = 'tunnel'
    app.lose(a)
    await seconds(600)
    network = 'works'
    tell()
    expect(await untilFound(a)).toBeLessThan(32)
    await seconds(10)
  }
  network = 'tunnel'
  app.lose(a)
  await seconds(600)
  network = 'works'
  dispatchEvent(new Event('online'))
  expect(isLost(a)).toBe(false)
})

test('nothing is asked for while nobody sees the app', async () => {
  app.lose(a)
  show(false)
  await seconds(3600)
  app.find(b)
  await seconds(60)
  expect(asked).toEqual([])
  network = 'works'
  show(true)
  await seconds(1)
  expect(isLost(a)).toBe(false)
})

test('on a slow line, a photo goes on loading in its place as soon as it has begun', async () => {
  app.lose(a)
  network = 'slow'
  await seconds(9)
  expect(isLost(a)).toBe(false)
  expect(asked).toEqual(['a'])
})

test('a request that never ends holds up nothing for long, also when the connection is back', async () => {
  network = 'silent'
  app.lose(a)
  await seconds(6)
  network = 'works'
  app.find(b)
  expect(await untilFound(a)).toBeLessThan(21)

  network = 'silent'
  await seconds(60)
  app.lose(a)
  app.lose(b)
  await seconds(6)
  network = 'works'
  dispatchEvent(new Event('online'))
  await seconds(60)
  expect([isLost(a), isLost(b)]).toEqual([false, false])
})
