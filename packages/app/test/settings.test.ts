import type { Settings } from '@flugpost/core'
import { expect, test } from 'vitest'
import { changeSettings, queries } from '../src/data.ts'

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
