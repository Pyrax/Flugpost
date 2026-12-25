import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { damage } from '../src/client/damage.ts'
import { startWorker } from '../src/client/engine.ts'
import { rescue } from '../src/client/rescue.ts'

vi.hoisted(() => vi.stubGlobal('__BUILD__', 'test'))

/** What Rust answers, and what was known about the damage by then. */
const asked: [string, string | undefined][] = []
let place = async (_command: string): Promise<unknown> => '/data/flugpost-rescue.db'
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (command: string) => {
    asked.push([command, damage.now()])
    return place(command)
  },
}))

const workers: string[] = []
/** Why nothing can be stored in the new database. Empty when it works, and without it no worker answers. */
let problem: string | undefined
beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  })
  vi.stubGlobal(
    'Worker',
    class {
      constructor(_: URL, { name }: { name: string }) {
        workers.push(name)
      }
      hear = (_: { data: unknown }) => {}
      addEventListener(type: string, hear: (event: { data: unknown }) => void) {
        if (type === 'message') this.hear = hear
      }
      postMessage({ id, name }: { id: number; name: string }) {
        if (problem === undefined) return
        const answer = problem ? { id, problem } : { id, result: 'saved' }
        this.hear({ data: name === 'rescue' ? answer : { id } })
      }
    },
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  asked.length = 0
  workers.length = 0
  problem = undefined
})

test('writes nothing into a database that is being rescued, also not in the background', async () => {
  damage.keep('half')
  await expect(startWorker('background', async () => {})).rejects.toThrow('malformed')
  expect(workers).toEqual([])
})

test('finds the file again when the app ends right after it was moved', async () => {
  // Nobody hears the answer any more.
  place = () => new Promise(() => {})
  void rescue()
  expect(asked).toEqual([['db_aside', 'asked']])
  // The next start leads back to this page, and Rust says the same place again, see db.rs.
  expect(damage.now()).toBe('asked')
  place = async () => '/data/flugpost-rescue.db'
  void rescue()
  await vi.waitFor(() => expect(workers).toEqual(['rescue']))
  expect(damage.now()).toBe('half')
})

test('opens the app when a rescue is over, also when the browser did not write that down any more', async () => {
  for (const [note, isHalf, after] of [
    ['half', false, undefined],
    ['half', true, 'half'],
    ['asked', false, 'asked'],
    ['gone', false, 'gone'],
  ] as const) {
    damage.keep(note)
    const checked = damage.check(async () => isHalf)
    if (after) await expect(checked).rejects.toThrow('malformed')
    else await checked
    expect(damage.now()).toBe(after)
  }
})

test('puts the file back when there is no room for a new one, and says how much it takes', async () => {
  problem = 'database or disk is full'
  place = async (command) => (command === 'db_back' ? 50_000_000 : '/data/flugpost-rescue.db')
  await expect(rescue()).rejects.toMatchObject({ message: problem, megabytes: 90 })
  expect(asked.map(([command]) => command)).toEqual(['db_aside', 'db_back'])
  // The next try begins with the file in its place.
  expect(damage.now()).toBe('asked')

  // Anything else goes on with the same file.
  asked.length = 0
  problem = 'disk I/O error'
  await expect(rescue()).rejects.toThrow(problem)
  expect(asked.map(([command]) => command)).toEqual(['db_aside'])
  expect(damage.now()).toBe('half')
})

test('tells Rust when everything is there, and only then opens the app again', async () => {
  problem = ''
  expect(await rescue()).toBe('saved')
  expect(asked).toEqual([
    ['db_aside', 'asked'],
    ['db_done', 'half'],
  ])
  expect(damage.now()).toBeUndefined()

  place = async (command) => {
    if (command === 'db_done') throw 'Access is denied.'
    return '/data/flugpost-rescue.db'
  }
  await expect(rescue()).rejects.toBe('Access is denied.')
  expect(damage.now()).toBe('half')
})
