import type { Settings } from '@flugpost/core'
import { sounds } from '@flugpost/themes/sounds'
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

test('a number that the assistant has set is among the choices', () => {
  expect(choices.refresh(45)[3]).toEqual([45, 'Every 45 minutes'])
  expect(choices.keep(60)).toContainEqual([60, '60 days'])
  expect(choices.keep(60).at(-1)).toEqual([0, 'Forever'])
  expect(choices.keep(90)).toEqual(choices.keep())
})

test('every sound of a theme can be heard in the settings', () => {
  const heard = choices.sound().map(([name]) => name)
  for (const own of Object.values(sounds)) expect(heard.toSorted()).toEqual(Object.keys(own).sort())
})
