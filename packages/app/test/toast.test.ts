import { UserError } from '@flugpost/core'
import { afterEach, expect, it, vi } from 'vitest'
import { messageOf } from '../src/data.ts'
import { limitText, stopText, tidyText } from '../src/stopped.ts'
import {
  during,
  freeToast,
  giveTime,
  holdToast,
  settle,
  toast,
  toasts,
  undoLast,
} from '../src/toast.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const texts = () =>
  toasts
    .get()
    .filter(({ isLeaving }) => !isLeaving)
    .map(({ text }) => text)

it('says what is going on only when it takes a while, and until it is done', async () => {
  vi.useFakeTimers()
  const quick = during('Quick', Promise.resolve('done'))
  await expect(quick).resolves.toBe('done')
  await vi.advanceTimersByTimeAsync(1000)
  expect(texts()).toEqual([])

  const slow = Promise.withResolvers<string>()
  const result = during('Slow', slow.promise)
  await vi.advanceTimersByTimeAsync(300)
  expect(texts()).toEqual([])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(texts()).toEqual(['Slow'])
  slow.reject(new Error('Broken'))
  await expect(result).rejects.toThrow('Broken')
  expect(texts()).toEqual([])
})

it('lets someone cancel what they wait for, and says nothing more about it', async () => {
  vi.useFakeTimers()
  const slow = Promise.withResolvers<string>()
  const stop = new AbortController()
  const first = during('Loading', slow.promise, stop)
  await vi.advanceTimersByTimeAsync(500)
  toasts.get().at(-1)?.action?.run()
  expect(stop.signal.aborted).toBe(true)
  expect(texts()).toEqual([])
  const second = during('Translating', slow.promise, stop)
  await vi.advanceTimersByTimeAsync(500)
  expect(texts()).toEqual([])
  slow.resolve('done')
  await expect(Promise.all([first, second])).resolves.toEqual(['done', 'done'])
})

it('takes back the last change also after its message has left, but only once and not much later', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('document', { hidden: false })
  const undo = vi.fn()
  toast('23 marked as read', { undo })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(texts()).toEqual([])
  expect(undoLast()).toBe(true)
  expect(undoLast()).toBe(false)
  expect(undo).toHaveBeenCalledTimes(1)

  toast('One more', { undo })
  await vi.advanceTimersByTimeAsync(6 * 60_000)
  expect(undoLast()).toBe(false)
  expect(undo).toHaveBeenCalledTimes(1)
})

it('gives people as much time as they have asked their phone for, and never less than usual', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('document', { hidden: false })
  const undo = () => {}
  toast('Usual', { undo })
  await vi.advanceTimersByTimeAsync(7900)
  expect(texts()).toEqual(['Usual'])
  await vi.advanceTimersByTimeAsync(200)
  expect(texts()).toEqual([])

  giveTime(5000, 30_000)
  toast('With a button', { undo })
  toast('A problem', { tone: 'error' })
  toast('Copied')
  await vi.advanceTimersByTimeAsync(4900)
  expect(texts()).toEqual(['With a button', 'A problem', 'Copied'])
  await vi.advanceTimersByTimeAsync(200)
  expect(texts()).toEqual(['With a button', 'A problem'])
  await vi.advanceTimersByTimeAsync(24_800)
  expect(texts()).toEqual(['With a button'])
  await vi.advanceTimersByTimeAsync(200)
  expect(texts()).toEqual([])
  giveTime(0, 0)
})

it('lets a message stay while someone touches it or has the focus on it, and goes on after that', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('document', { hidden: false })
  toast('Deleted', { undo: () => {} })
  const id = toasts.get().at(-1)?.id ?? 0
  await vi.advanceTimersByTimeAsync(1000)
  holdToast(id, 'pointer')
  await vi.advanceTimersByTimeAsync(20_000)
  holdToast(id, 'focus')
  freeToast(id, 'pointer')
  await vi.advanceTimersByTimeAsync(20_000)
  expect(texts()).toEqual(['Deleted'])
  // Seven of the eight seconds are left.
  freeToast(id, 'focus')
  await vi.advanceTimersByTimeAsync(6900)
  expect(texts()).toEqual(['Deleted'])
  // Close to the end, there is a moment to come back.
  holdToast(id, 'pointer')
  freeToast(id, 'pointer')
  await vi.advanceTimersByTimeAsync(2400)
  expect(texts()).toEqual(['Deleted'])
  await vi.advanceTimersByTimeAsync(200)
  expect(texts()).toEqual([])
})

it('drops the message about a command that failed as soon as it works', () => {
  vi.useFakeTimers()
  vi.stubGlobal('document', { hidden: false })
  toast('Wrong password', { tone: 'error', of: 'sync.connect' })
  toast('No connection', { tone: 'error', of: 'feeds.add' })
  settle('sync.connect')
  expect(texts()).toEqual(['No connection'])
})

it('tells nobody to delete their data because another service has a problem', () => {
  const damaged = 'database disk image is malformed'
  const text = messageOf(new Error(damaged))
  expect(text).toContain('Some of your data on this device is damaged')
  expect(text).not.toMatch(/delete|clear|again/)
  expect(messageOf(new Error('database or disk is full'))).toContain('Free some space')
  for (const error of [
    new UserError(`gotify.example answered with error 500: ${damaged}`),
    new UserError(damaged),
    new Error('malformed JSON'),
  ])
    expect(messageOf(error)).toBe(error.message)
})

it('says in the time of the person when a server on Cloudflare goes on', () => {
  const until = Date.UTC(2026, 11, 26)
  const time = new Date(until).toTimeString().slice(0, 5)
  vi.stubGlobal('navigator', { language: 'en-GB' })
  for (const text of [
    stopText({ kind: 'limit', until }, true),
    limitText({ kind: 'limit', until }),
  ])
    expect(text).toContain(`at ${time}`)
  // Only on a device can the person free some space.
  expect(stopText({ kind: 'full' }, false)).toContain('you free some space')
  expect(stopText({ kind: 'full' }, true)).toContain('your server')
  expect(tidyText({ deleted: 12, isFull: false })).toContain('room')
  // The full disk may be that of a server, where the device in the hand has nothing to do with it.
  for (const deleted of [0, 12]) {
    const text = tidyText({ deleted, isFull: true })
    expect(text).toContain('Something else has to go')
    expect(text).not.toContain('device')
  }
})
