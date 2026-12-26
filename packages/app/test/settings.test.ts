import type { Settings } from '@flugpost/core'
import { expect, test } from 'vitest'
import { changeSettings, queries } from '../src/data.ts'
import { choices } from '../src/settings.ts'

const queryKey = ['settings.get', {}]
const theme = () => queries.getQueryData<Settings>(queryKey)?.theme
const settings = (theme: string) => ({ theme }) as Settings

test('a theme that was just chosen is not taken back by an answer from before', async () => {
  queries.setQueryData(queryKey, settings('altitude'))
  const saves: ((saved: Settings | false) => void)[] = []
  const choose = (theme: string) =>
    changeSettings({ theme }, () => new Promise((done) => saves.push(done)))

  const first = choose('station')
  const second = choose('archive')
  expect(theme()).toBe('archive')
  saves[0]?.(settings('station'))
  await first
  expect(theme()).toBe('archive')
  saves[1]?.(settings('archive'))
  expect(await second).toBe(true)
  expect(theme()).toBe('archive')

  const third = choose('airship')
  expect(theme()).toBe('airship')
  saves[2]?.(false)
  expect(await third).toBe(false)
  expect(theme()).toBe('archive')
})

test('a theme that is chosen right after the switch takes it along', async () => {
  const sent: object[] = []
  const saves: ((saved: Settings | false) => void)[] = []
  const change = (patch: Parameters<typeof changeSettings>[0]) =>
    changeSettings(patch, (change) => {
      sent.push(change)
      return new Promise((done) => saves.push(done))
    })
  const all = [change({ ownLook: true }), change({ theme: 'station' }), change({ ownLook: false })]
  // None of them waits. One without an answer would hold up the others, and a page that closes would lose them.
  expect(sent).toEqual([{ ownLook: true }, { ownLook: true, theme: 'station' }, { ownLook: false }])
  for (const done of saves) done(false)
  await Promise.all(all)
  void change({ theme: 'archive' })
  expect(sent.at(-1)).toEqual({ theme: 'archive' })
  saves.at(-1)?.(false)
})

test('a number that the assistant has set is among the choices', () => {
  expect(choices.refresh(45)[3]).toEqual([45, 'Every 45 minutes'])
  expect(choices.keep(60)).toContainEqual([60, '60 days'])
  expect(choices.keep(60).at(-1)).toEqual([0, 'Forever'])
  expect(choices.keep(90)).toEqual(choices.keep())
})
