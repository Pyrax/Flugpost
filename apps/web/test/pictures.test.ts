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
