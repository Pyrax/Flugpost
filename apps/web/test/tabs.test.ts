import type { Question, Reply } from '@flugpost/core/apart'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { joinTabs } from '../src/client/browser/tabs.ts'

/** Several tabs of one page, with the locks and the messages that a browser has for them. */

/** What happens to a tab that is asleep reaches it when it wakes up. */
const asleep = new Map<string, (() => void)[]>()
const reach = (owner: string, event: () => void) => {
  const missed = asleep.get(owner)
  if (missed) missed.push(event)
  else event()
}
function wake(name: string) {
  const missed = asleep.get(name) ?? []
  asleep.delete(name)
  for (const event of missed) event()
}

type Lock = { run: () => Promise<unknown>; refuse: (error: unknown) => void }
let holder: Lock | undefined
let line: Lock[] = []
const next = () => {
  const lock = line.shift()
  holder = lock
  void lock?.run().finally(() => {
    if (holder === lock) next()
  })
}
const aborted = () => Object.assign(new Error('gone'), { name: 'AbortError' })
const requestFrom = (
  owner: string,
  { steal, signal }: { steal?: boolean; signal?: AbortSignal },
  work: () => Promise<unknown>,
) =>
  new Promise((resolve, reject) => {
    const run = () =>
      work().then(resolve, (error) => {
        reject(error)
      })
    const lock = { run, refuse: (error: unknown) => reach(owner, () => reject(error)) }
    signal?.addEventListener('abort', () => {
      if (!line.includes(lock)) return
      line = line.filter((one) => one !== lock)
      reject(aborted())
    })
    if (steal) {
      holder?.refuse(aborted())
      holder = undefined
      line.unshift(lock)
    } else line.push(lock)
    if (!holder) next()
  })

const channels = new Set<Channel>()
let opening = ''
class Channel {
  owner = opening
  hear = (_: { data: unknown }) => {}
  constructor() {
    channels.add(this)
  }
  addEventListener(_: string, hear: Channel['hear']) {
    this.hear = hear
  }
  postMessage(data: unknown) {
    for (const other of channels)
      if (other !== this) setTimeout(() => reach(other.owner, () => other.hear({ data })), 1)
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('__BUILT__', 1)
  vi.stubGlobal('BroadcastChannel', Channel)
  // Each lock is asked for by the tab that does something at this moment.
  vi.stubGlobal('navigator', {
    locks: {
      request: (_: string, options: Parameters<typeof requestFrom>[1], work: Lock['run']) =>
        requestFrom(opening, options, work),
    },
  })
  holder = undefined
  line = []
  channels.clear()
  asleep.clear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Who has the files open. */
let files: string | undefined
const log: string[] = []

/** `start` is how long this tab takes to open the files, `busy` how long an answer takes. */
function openTab(name: string, { start = 10, busy = 5, first = 1 } = {}) {
  opening = name
  const replies: Reply[] = []
  let id = first * 1000
  const tabs = joinTabs({
    async lead(mayGoOn, block) {
      for (let tries = 0; files && files !== name; tries++) {
        if (!mayGoOn()) return undefined
        if (tries === 20) block()
        await new Promise((done) => setTimeout(done, 200))
      }
      files = name
      await new Promise((done) => setTimeout(done, start))
      return ({ id, name: command }: Question) => {
        log.push(`${name} ${command}`)
        setTimeout(() => tabs.reply({ id, result: name }), busy)
      }
    },
    rest: () => {
      files = undefined
    },
    tell: (reply) => replies.push(reply),
    renew: () => log.push(`${name} renews`),
    block: () => log.push(`${name} is blocked`),
    fail: (error) => log.push(`${name} fails: ${error}`),
  })
  return {
    ...tabs,
    come() {
      opening = name
      tabs.come()
    },
    ask: (command: string) => tabs.ask({ id: ++id, name: command as Question['name'] }),
    replies: () => replies.map((reply) => ('result' in reply ? reply.result : 'problem')),
    close() {
      for (const channel of channels) if (channel.owner === name) channels.delete(channel)
    },
  }
}

beforeEach(() => {
  files = undefined
  log.length = 0
})
const pass = (time: number) => vi.advanceTimersByTimeAsync(time)

test('one tab answers for all, and the next one goes on when nobody sees it any more', async () => {
  const one = openTab('one')
  one.come()
  const two = openTab('two', { first: 2 })
  two.come()
  await pass(100)
  for (const tab of [one, two]) tab.ask('articles.list')
  await pass(100)
  expect([one.replies(), two.replies()]).toEqual([['one'], ['one']])
  one.go()
  await pass(100)
  two.ask('articles.list')
  await pass(100)
  expect(two.replies()).toEqual(['one', 'two'])
})

test('what someone has typed is saved when they leave the page at the same moment', async () => {
  const phone = openTab('phone', { busy: 300 })
  phone.come()
  await pass(100)
  phone.ask('articles.note')
  phone.go()
  await pass(100)
  expect(files).toBe('phone')
  await pass(300)
  expect(phone.replies()).toEqual(['phone'])
  expect(files).toBeUndefined()
  // Also when it comes a moment later.
  phone.ask('articles.note')
  await pass(400)
  expect(phone.replies()).toEqual(['phone', 'phone'])
  expect(files).toBeUndefined()
  // Reading can wait until someone is there again.
  phone.ask('articles.list')
  await pass(20_000)
  expect(phone.replies()).toHaveLength(2)
  phone.come()
  await pass(500)
  expect(phone.replies()).toHaveLength(3)
})

test('a leader is taken for asleep only when it does not hear a question for long', async () => {
  const one = openTab('one')
  one.come()
  const two = openTab('two', { first: 2 })
  two.come()
  await pass(100)
  two.ask('articles.list')
  await pass(7850)
  // The leader has work to do at this moment, and hears of this a little later.
  asleep.set('one', [])
  two.ask('articles.list')
  await pass(500)
  expect(one.isLeading()).toBe(true)
  await pass(13_000)
  expect(log).toContain('two is blocked')
  expect(two.isLeading()).toBe(false)
  wake('one')
  // Its page is awake, and closes the files.
  await pass(1000)
  expect(two.isLeading()).toBe(true)
  expect(two.replies()).toHaveLength(2)
})

test('who loses the lead says so about what was under way', async () => {
  const one = openTab('one', { busy: 60_000 })
  one.come()
  const two = openTab('two', { first: 2 })
  two.come()
  await pass(100)
  one.ask('feeds.add')
  asleep.set('one', [])
  two.ask('articles.list')
  await pass(9000)
  wake('one')
  await pass(500)
  expect(one.replies()).toEqual(['problem'])
  expect(two.isLeading()).toBe(true)
  one.ask('articles.list')
  await pass(100)
  expect(one.replies()).toEqual(['problem', 'two'])
})

test('a leader that needs long to start keeps its place', async () => {
  const one = openTab('one', { start: 30_000 })
  one.come()
  const two = openTab('two', { first: 2 })
  two.come()
  two.ask('articles.list')
  await pass(31_000)
  expect(one.isLeading()).toBe(true)
  expect(two.replies()).toEqual(['one'])
  expect(log).toEqual(['one articles.list'])
})
