import { expect, it } from 'vitest'
import { faultOf, noteRun } from '../src/plugins.ts'

it('keeps what went wrong until the plugin works again at the same place', () => {
  const units = { id: 'units', installedAt: 1 }
  noteRun(units, 'panel', 'x is not defined')
  expect(faultOf(units)).toMatchObject({ problem: 'x is not defined', at: expect.any(Number) })
  expect(faultOf({ id: 'dates', installedAt: 1 })).toBeUndefined()
  noteRun(units, 'background')
  expect(faultOf(units)).toBeDefined()
  // Another version begins anew.
  expect(faultOf({ ...units, installedAt: 2 })).toBeUndefined()
  noteRun(units, 'panel')
  expect(faultOf(units)).toBeUndefined()
})

it('tells once that a plugin keeps failing, and again only for another version', () => {
  const run = (installedAt: number, problem?: string) =>
    noteRun({ id: 'trends', installedAt }, 'panel', problem)
  expect([run(1, 'No'), run(1, 'No'), run(1), run(1, 'No'), run(1, 'No')]).not.toContain(true)
  expect(run(1, 'No')).toBe(true)
  run(1)
  for (let times = 0; times < 5; times++) expect(run(1, 'No')).toBe(false)
  expect([run(2, 'No'), run(2, 'No'), run(2, 'No')]).toEqual([false, false, true])
})

it('tells nobody that a plugin fails while there is no network', () => {
  const studies = { id: 'studies', installedAt: 1 }
  for (let times = 0; times < 5; times++)
    expect(noteRun(studies, 'panel', 'api.example.com could not be reached.', true)).toBe(false)
  expect(faultOf(studies)?.problem).toBe('api.example.com could not be reached.')
})
