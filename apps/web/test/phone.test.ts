import { toast, toasts } from '@flugpost/app/toast'
import { afterEach, expect, test, vi } from 'vitest'
import { startPhone } from '../src/client/phone.ts'

const android = vi.hoisted(() => ({ patience: undefined as number[] | undefined }))
vi.mock('../src/client/phone-native.ts', () => ({
  ask: async (name: string) => {
    if (name !== 'patience') return 'yes'
    if (!android.patience) throw new Error('Command patience not found')
    return android.patience
  },
}))
vi.mock('../src/client/players.ts', () => ({ showPlayers: () => {} }))
vi.mock('../src/app/platform.ts', () => ({ setPlatform: () => {} }))
vi.mock('../src/app/shell.ts', () => ({ isIphone: false }))

afterEach(() => vi.unstubAllGlobals())

test('messages stay as long as Android asks for, also after someone changed that', async () => {
  const page = Object.assign(new EventTarget(), { hidden: false })
  vi.stubGlobal('document', page)
  vi.stubGlobal('addEventListener', () => {})
  /** How long a message stays, and one with a button. */
  const stays = async () => {
    // The answer of Android is on its way.
    await new Promise((done) => setTimeout(done))
    toast('Copied')
    toast('Deleted', { undo: () => {} })
    return toasts
      .get()
      .slice(-2)
      .map(({ stay }) => stay)
  }
  startPhone()
  expect(await stays()).toEqual([3500, 8000])
  android.patience = [10_000, 30_000]
  page.dispatchEvent(new Event('visibilitychange'))
  expect(await stays()).toEqual([10_000, 30_000])
  android.patience = [0, 0]
  page.dispatchEvent(new Event('visibilitychange'))
  expect(await stays()).toEqual([3500, 8000])
})
