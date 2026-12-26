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
  'circuit/board-dark-3d130666911e352d0478f17051866a76.avif',
  'circuit/board-dark-d1ca396b7a2ae0078f8c3e3ea053db5b.webp',
  'circuit/board-dark-narrow-94ca8b8aa1a3d67875606bf6200f62f9.avif',
  'circuit/board-dark-narrow-ef7a5037e4481b69ada82d59094f0a48.webp',
  'circuit/board-light-30a0ec7b454498e08b06f70521dc41d9.webp',
  'circuit/board-light-a46915cf862400de1137b76b1b5a3afb.avif',
  'circuit/board-light-narrow-646a3aa1040e19da1c77aff0c7fbc4bd.avif',
  'circuit/board-light-narrow-f5c37eb622101542cb1077cbc8a3e333.webp',
  'circuit/chip-dark-left-4ac87269c6b7b3bd518d79e6569251c1.avif',
  'circuit/chip-dark-left-d1dd2e126457ac7c74069e79eebfa395.webp',
  'circuit/chip-dark-middle-2780fa90ca7595ce6f22dfa6358d0492.webp',
  'circuit/chip-dark-middle-5fb769452b787b3ad37b54c530c1a0ad.avif',
  'circuit/chip-dark-right-d203e98a910a98d04b731f201a7c5fe4.avif',
  'circuit/chip-dark-right-e12f1dcbf6f6755ad24746472d01ea86.webp',
  'circuit/chip-light-left-b6eec1e7064560b5a642306ce5b58c07.avif',
  'circuit/chip-light-left-cb91171f75956d87a7054c7cf477449f.webp',
  'circuit/chip-light-middle-42d94608bf36ccddb460544f32ea8e4b.avif',
  'circuit/chip-light-middle-e3226906bbc546b4f7cbb683e6b6593e.webp',
  'circuit/chip-light-right-37d13ab0a38f473f4b5fa18f9abb8c56.webp',
  'circuit/chip-light-right-dc4c55b185ebd93b79f7f2a36e4db5bd.avif',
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
