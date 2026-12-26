import { createHash } from 'node:crypto'
import type { Settings } from '@flugpost/core'
import { paletteBase, palettes, themes } from '@flugpost/themes'
import { onDemand } from '@flugpost/themes/on-demand'
import { beforeEach, expect, test, vi } from 'vitest'
import { published } from '../pictures.ts'

vi.hoisted(() => {
  vi.stubGlobal('__BUILD__', 'test')
  vi.stubGlobal('location', { origin: 'http://tauri.localhost' })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {} }))
})

const website = 'https://pictures.example/'
const files = vi.hoisted(() => ({ day: 'A blue sky', night: 'Many stars' }))
const nameOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32)
const day = `${website}day-${nameOf(files.day)}.avif`
const night = `${website}night-${nameOf(files.night)}.avif`

/** What the website answers. An error stands for a device without a connection. */
let web: Record<string, string> | Error
const asked: string[] = []
vi.mock('../src/client/proxy.ts', () => ({
  fetchOut: async (address: string) => {
    asked.push(address)
    if (web instanceof Error) throw web
    return new Response(web[address])
  },
}))

/** The storage of the device. It stays when the app is closed. */
const kept = new Map<string, ArrayBuffer>()
vi.mock('../src/app/kept.ts', () => ({
  valuesIn: () => async (_: string, use: (values: object) => unknown) =>
    use({
      get: (key: string) => kept.get(key),
      put: (value: ArrayBuffer, key: string) => kept.set(key, value),
      getAllKeys: () => [...kept.keys()],
      delete: (key: string) => kept.delete(key),
    }),
}))

/** Starts the app, whose build has put addresses in the place of the pictures. */
async function start() {
  vi.resetModules()
  vi.doMock('@flugpost/themes/on-demand', () => ({ onDemand: { altitude: { day, night } } }))
  const pictures = await import('../src/themes/pictures.ts')
  await pictures.openPictures('altitude')
  return {
    ...pictures,
    here: () => [...pictures.taken.get().keys()],
    isBare: () => pictures.bare.get().has('altitude'),
  }
}

beforeEach(() => {
  web = { [day]: files.day, [night]: files.night }
  asked.length = 0
  kept.clear()
})

test('knows the pictures of each theme that the apps download', async () => {
  const ids = themes.filter((theme) => theme.onDemand).map(({ id }) => id)
  expect(Object.keys(onDemand)).toEqual(ids)
})

/**
 * An app that is out asks for the pictures that it was built with, for as long as someone uses it. So names are only
 * added here. If you change a picture, move the one before with its name into a folder such as "old/1" beside it, and it
 * keeps its address.
 */
const names = [
  'altitude/day-437940e6ee1dcaf1024ce184a09a440f.avif',
  'altitude/day-c306cd4bac8c91dce9c09f3159555acd.webp',
  'altitude/day-near-5e9507c989616b49f6061e48324f7e0f.webp',
  'altitude/day-near-d9aa59d72502b9e2bdb38ffbd5620726.avif',
  'altitude/night-2d84b36bf9a7b69940b344a1dd6a6948.avif',
  'altitude/night-f99930bdc0501c720705b51b3b19fd1b.webp',
  'altitude/night-near-2412843b32d3647bc6960e37c4072025.avif',
  'altitude/night-near-94fd9a9ae008d5ec544da6c0c3282896.webp',
  'circuit/board-dark-1aadea0a53db8c83b262ace86c0567be.webp',
  'circuit/board-dark-ef00b0825a97611a4db033468a54e4b0.avif',
  'circuit/board-dark-narrow-82031a099b8770042c44df560de6cb14.avif',
  'circuit/board-dark-narrow-c063571e1e85e0c929bbb286499acd19.webp',
  'circuit/board-light-2740027de9299aaef9b9fdf362c75755.avif',
  'circuit/board-light-eb550a6cf4775f52c7e92c71c2ff7c22.webp',
  'circuit/board-light-narrow-649b1c56ef96ea3863c08735465b8994.avif',
  'circuit/board-light-narrow-651d304147e97b0863b8e14663134aa9.webp',
  'circuit/chip-left-553839e7409a06aeb441d7794a4c11f0.avif',
  'circuit/chip-left-570617bad0b4e31d71bb8e3c924dc658.webp',
  'circuit/chip-middle-433411970d5723ea205c616b9f6eb028.webp',
  'circuit/chip-middle-e7bddb7e8e9bea0c63d70868c4db498b.avif',
  'circuit/chip-right-1bfc6a7382e8361201de4acd3494a356.avif',
  'circuit/chip-right-49946a7cc9bb014220782cba4014f1d5.webp',
  'data-center/hall-dark-25fa9e91129c664d07ba76c4c9fe5f84.webp',
  'data-center/hall-dark-c4bf2124aaeb5bb37deef9e2a1225e7f.avif',
  'data-center/hall-dark-narrow-3f90d8cd9555e57700c6a479600193f3.avif',
  'data-center/hall-dark-narrow-a04691ce92aa42194269fff1ea2fc582.webp',
  'data-center/hall-dark-off-56434863c4469b2fee417f7d7fd6ac9d.avif',
  'data-center/hall-dark-off-92d95a148ce008cd1b85fe5263fc469f.webp',
  'data-center/hall-dark-off-narrow-09d32abb43151b8695d66ee315ac9136.webp',
  'data-center/hall-dark-off-narrow-fe800455a7c8f030fac8d7eb46b534ea.avif',
  'data-center/hall-light-0a2cb0efb30a18b61d16ab9a163006ff.avif',
  'data-center/hall-light-9b853b0ed0c0f690e9649654b60b08bf.webp',
  'data-center/hall-light-narrow-776b4681ed5b5ca3e08428315c9cc344.avif',
  'data-center/hall-light-narrow-e7ce51f66de84215f96d967623df8e3f.webp',
  'data-center/hall-light-off-0628aebb1d332526a90f0ccef9cdc87d.avif',
  'data-center/hall-light-off-de8d6138b7bbc39f13ed1119d0f4941b.webp',
  'data-center/hall-light-off-narrow-05b0ab740eb5b8eb3957c7ba11462c34.webp',
  'data-center/hall-light-off-narrow-f5fd69021ab5618d15f7e7e5a325fd71.avif',
  'data-center/rack-81cb0baf555e49f3ac07e3c9941d934e.avif',
  'data-center/rack-bca750230a49f0bcd452fc19821b1438.webp',
  'globe/chart-0100c0ea11d1bab4c0b3cff847286f67.webp',
  'globe/chart-0658e6aa1738bf017734ced724adcd6f.avif',
  'globe/day-05ed285884b1420406c99f967f043579.webp',
  'globe/day-2e76ff8a7b63ee172408266a9cb6ebd6.avif',
  'globe/lights-0b5aa29aadf751232ec497d8653a81fd.webp',
  'globe/lights-25778bfe22e055a427ca7febee7a46fc.avif',
  'globe/relief-464e2fe9c336d4b36c86c9c74b491daf.avif',
  'globe/relief-9e6dcd30cb2e54e22a86133b10d22863.webp',
]

test('takes no picture from the website that an app may still ask for', () => {
  expect([...published.values()].sort()).toEqual(names)
})

test('themes that only change the colors need no picture', async () => {
  const { lookOf } = await import('../src/app/theme.ts')
  const looks = palettes.map(({ id }) => lookOf({ theme: id } as Settings, []))
  expect(looks.length).toBeGreaterThan(5)
  for (const { colors } of looks) expect(colors?.picture).toBe(false)
  // Their colors are made for this layout.
  expect(new Set(looks.map(({ theme }) => theme))).toEqual(new Set([paletteBase]))
})

test('shows Altitude from the first moment to those who began with it', async () => {
  const values = new Map([['flugpost:started', 'yes']])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  })
  const themeNow = async () => {
    vi.resetModules()
    return (await import('../src/app/theme.ts')).look.get().theme
  }
  expect(await themeNow()).toBe('altitude')
  // Somebody who is new sees Airship also the next time.
  values.clear()
  expect(await themeNow()).toBe('airship')
  values.set('flugpost:started', 'yes')
  expect(await themeNow()).toBe('airship')
})

test('downloads the pictures of a theme once, and has them when it starts without a connection', async () => {
  const app = await start()
  expect(app.isBare()).toBe(true)
  await Promise.all([app.getPictures('altitude'), app.getPictures('altitude')])
  expect(app.isBare()).toBe(false)
  expect(app.here()).toEqual([day, night])
  expect(asked).toEqual([day, night])
  web = new Error('Not connected')
  const later = await start()
  expect(later.isBare()).toBe(false)
  expect(later.here()).toEqual([day, night])
  await later.getPictures('altitude')
})

test('tries again after it had no connection', async () => {
  web = new Error('Not connected')
  const app = await start()
  await expect(app.getPictures('altitude')).rejects.toThrow('Not connected')
  expect(app.isBare()).toBe(true)
  web = { [day]: files.day, [night]: files.night }
  await app.getPictures('altitude')
  expect(app.isBare()).toBe(false)
})

test('takes nothing else in the place of a picture', async () => {
  web = { [day]: files.day, [night]: '<h1>Sign in to the Wi-Fi of the hotel</h1>' }
  const app = await start()
  await expect(app.getPictures('altitude')).rejects.toThrow('not what it should be')
  expect(app.isBare()).toBe(true)
  expect(kept.size).toBe(0)
})

test('downloads only what an update has changed, and forgets what it replaced', async () => {
  const before = `${website}night-before.avif`
  kept.set(day, new TextEncoder().encode(files.day).buffer)
  kept.set(before, new ArrayBuffer(8))
  const app = await start()
  expect(app.isBare()).toBe(true)
  await app.getPictures('altitude')
  expect(asked).toEqual([night])
  await vi.waitFor(() => expect([...kept.keys()].sort()).toEqual([day, night].sort()))
})
