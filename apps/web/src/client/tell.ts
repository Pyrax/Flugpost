import type { Client, Notice, Topic } from '@flugpost/core'
import { keepTold, placeOf, sortNotices, toldBefore } from '../app/notices.ts'

/**
 * Works on a phone, and tells about what was found if nobody sees the app. An AI can take longer than Android waits, so
 * what is there after two minutes is told by then.
 */
export async function workAndTell(
  work: () => Promise<unknown>,
  client: Client,
  note: (notice: Notice, path: string) => unknown,
  isHidden = () => true,
): Promise<void> {
  const tellHidden = async () => {
    if (!isHidden()) return
    const [settings, notices] = await Promise.all([
      client.call('settings.get', {}),
      client.call('notices.list', { status: 'new' }),
    ])
    const { fresh, told } = sortNotices(notices, settings, toldBefore())
    keepTold(told)
    if (!settings.notifications.channels.includes('app')) return
    for (const notice of fresh.slice(0, 8)) await note(notice, placeOf(notice))
  }
  const early = setTimeout(() => void tellHidden().catch(() => {}), 120_000)
  try {
    await work()
  } finally {
    clearTimeout(early)
    await tellHidden()
  }
}

/** The round of the window. While it runs, the one in the background waits. */
export const inWindow = <T>(work: () => Promise<T>): Promise<T> =>
  navigator.locks ? navigator.locks.request('round', { ifAvailable: true }, work) : work()

/**
 * Someone may just have left the app, and two rounds at once could send the same message twice. But Android can also
 * put the window to sleep in the middle of its round, so nobody waits for long.
 */
export async function afterWindow<T>(work: () => Promise<T>): Promise<T> {
  let hasBegun = false
  const begin = () => {
    hasBegun = true
    return work()
  }
  try {
    return await navigator.locks.request('round', { signal: AbortSignal.timeout(30_000) }, begin)
  } catch (error) {
    if (hasBegun) throw error
    return work()
  }
}

const changesKey = 'flugpost:changes'

/** What the work in the background has changed since the window took it last. */
export function takeChanges(): Topic[] {
  const topics = (localStorage.getItem(changesKey) ?? '').split(' ').filter(Boolean)
  localStorage.removeItem(changesKey)
  return topics as Topic[]
}
export const keepChanges = (topics: Topic[]) =>
  localStorage.setItem(changesKey, [...new Set([...takeChanges(), ...topics])].join(' '))
