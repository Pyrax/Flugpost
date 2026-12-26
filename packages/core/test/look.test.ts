import { expect, test } from 'vitest'
import { createSession, createUser, readSession } from '../src/accounts.ts'
import type { Client, CommandName, Engine, Input } from '../src/index.ts'
import { setup, sharedFiles } from './setup.ts'

const lookOf = async (client: Pick<Client, 'call'>) => {
  const { theme, mode, textSize, justify, ownLook } = await client.call('settings.get', {})
  return [theme, mode, textSize, justify, ownLook]
}
const usual = ['airship', 'system', 'medium', false, false]
const pink = JSON.stringify({
  flugpost: 1,
  id: 'pink',
  name: 'Pink',
  version: '1',
  theme: { base: 'station', light: { bg: '#ffccdd' } },
})

async function twoDevices() {
  const { files, disk } = sharedFiles()
  const laptop = await setup({}, { files, kind: 'desktop' })
  const phone = await setup({}, { files, kind: 'desktop' })
  for (const { client } of [laptop, phone])
    await client.call('sync.connect', { kind: 'folder', folder: 'sync' })
  const syncAll = async () => {
    for (const { client, pass } of [laptop, phone, laptop, phone]) {
      pass(1)
      await client.call('sync.now', {})
    }
  }
  return { laptop, phone, disk, syncAll }
}

test('a device with a look of its own keeps it, and everything else still syncs', async () => {
  const { laptop, phone, disk, syncAll } = await twoDevices()
  await laptop.client.call('settings.update', { theme: 'station', textSize: 'large' })
  await syncAll()

  // It begins with what is on the screen.
  await phone.client.call('settings.update', { ownLook: true })
  expect(await lookOf(phone.client)).toEqual(['station', 'system', 'large', false, true])
  await phone.client.call('settings.update', { theme: 'archive', mode: 'dark', order: 'oldest' })
  await phone.client.call('settings.update', { justify: true })
  await laptop.client.call('settings.update', { mode: 'light', sounds: false })
  await syncAll()
  const own = ['archive', 'dark', 'large', true, true]
  expect(await lookOf(phone.client)).toEqual(own)
  expect(await lookOf(laptop.client)).toEqual(['station', 'light', 'large', false, false])
  expect(await phone.client.call('settings.get', {})).toMatchObject({ sounds: false })
  expect(await laptop.client.call('settings.get', {})).toMatchObject({ order: 'oldest' })
  const kept = JSON.stringify(await phone.client.call('data.export', {}))
  for (const text of [...disk.values(), kept]) expect(text).not.toMatch(/archive|ownLook/)

  // Without it, the phone looks like the others again, and changes them too.
  await phone.client.call('settings.update', { ownLook: false })
  expect(await lookOf(phone.client)).toEqual(await lookOf(laptop.client))
  await phone.client.call('settings.update', { theme: 'nord' })
  await syncAll()
  expect(await lookOf(laptop.client)).toEqual(['nord', 'light', 'large', false, false])
})

test('one change can turn it on or off and choose a look', async () => {
  const { laptop, phone, syncAll } = await twoDevices()
  await phone.client.call('settings.update', { ownLook: true, theme: 'station' })
  await syncAll()
  expect(await lookOf(phone.client)).toEqual(['station', ...usual.slice(1, 4), true])
  expect(await lookOf(laptop.client)).toEqual(usual)
  await phone.client.call('settings.update', { ownLook: false, theme: 'archive' })
  await syncAll()
  for (const { client } of [laptop, phone])
    expect(await lookOf(client)).toEqual(['archive', ...usual.slice(1)])
})

test('a theme that is chosen right after the switch stays on the device', async () => {
  const { client } = await setup({}, { kind: 'phone' })
  await Promise.all([
    client.call('settings.update', { ownLook: true }),
    client.call('settings.update', { theme: 'station' }),
    client.call('settings.update', { mode: 'dark' }),
  ])
  expect(await lookOf(client)).toEqual(['station', 'dark', 'medium', false, true])
  await client.call('settings.update', { ownLook: false })
  expect(await lookOf(client)).toEqual(usual)
})

test('a look that another version has stored does no harm', async () => {
  const { client, engine } = await setup({}, { kind: 'phone' })
  await client.call('settings.update', { ownLook: true, mode: 'dark', textSize: 'huge' })
  await engine.system.db.run(
    `UPDATE settings SET value = json_set(value, '$.textSize', 'gigantic', '$.font', 'serif') WHERE key = 'device:look'`,
  )
  expect(await lookOf(client)).toEqual(['airship', 'dark', 'medium', false, true])
})

test('a theme that goes is also left where it is only the look of this device', async () => {
  const { client } = await setup({}, { kind: 'phone' })
  await client.call('plugins.install', { source: pink })
  await client.call('settings.update', { ownLook: true, theme: 'pink' })
  expect((await client.call('extras.list', {})).theme).toBe('pink')
  await client.call('plugins.remove', { id: 'pink' })
  expect(await lookOf(client)).toEqual(['station', ...usual.slice(1, 4), true])
  await client.call('settings.update', { ownLook: false })
  expect(await lookOf(client)).toEqual(usual)
})

test('a theme that goes here stays on the devices that show it', async () => {
  const { laptop, phone, syncAll } = await twoDevices()
  for (const { client } of [laptop, phone]) await client.call('plugins.install', { source: pink })
  await laptop.client.call('settings.update', { theme: 'pink' })
  await syncAll()
  await phone.client.call('settings.update', { ownLook: true, theme: 'archive' })
  await phone.client.call('plugins.enable', { id: 'pink', enabled: false })
  await phone.client.call('plugins.remove', { id: 'pink' })
  await syncAll()
  expect((await lookOf(laptop.client))[0]).toBe('pink')
  expect((await lookOf(phone.client))[0]).toBe('archive')
})

test('on a server, each browser can have a look of its own until it is signed out', async () => {
  const { engine, pass } = await setup()
  const { system } = engine
  const ada = await createUser(system, { name: 'Ada', role: 'owner' })
  const signIn = async (kind: 'web' | 'device') => {
    const { id = '' } =
      (await readSession(system, await createSession(system, ada, kind, kind))) ?? {}
    return { id, call: as(engine, { userId: ada, role: 'owner', id }) }
  }
  const [laptop, phone, script] = [await signIn('web'), await signIn('web'), await signIn('device')]
  await phone.call('settings.update', { ownLook: true, theme: 'station' })
  await laptop.call('settings.update', { theme: 'archive' })
  expect(await lookOf(phone)).toEqual(['station', ...usual.slice(1, 4), true])
  expect(await lookOf(laptop)).toEqual(['archive', ...usual.slice(1)])
  // It has no screen, so nobody would see that anything happened.
  await expect(script.call('settings.update', { ownLook: true })).rejects.toThrow('look of its own')
  expect(await lookOf(script)).toEqual(['archive', ...usual.slice(1)])

  const looks = () => system.db.all("SELECT key FROM settings WHERE key LIKE 'device:look%'")
  await engine.prune()
  expect(await looks()).toEqual([{ key: `device:look:${phone.id}` }])
  pass(91 * 24 * 60)
  await engine.prune()
  expect(await looks()).toEqual([])
})

const as =
  (engine: Engine, who: Parameters<Engine['call']>[0]): Client['call'] =>
  <Name extends CommandName>(name: Name, input: Input<Name>) =>
    engine.call(who, name, input)
