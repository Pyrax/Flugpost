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
    const [settings, notices, { tellsNews }] = await Promise.all([
      client.call('settings.get', {}),
      client.call('notices.list', { status: 'new' }),
      client.call('push.state', {}),
    ])
    const { fresh, told } = sortNotices(notices, settings, toldBefore())
    keepTold(told)
    if (!settings.notifications.channels.includes('app')) return
    // The server has told how many articles are new. Whether it told about one of them, Notes.kt knows.
    const left = fresh.filter(({ kind }) => kind !== 'news' || !tellsNews)
    for (const notice of left.slice(0, 8)) await note(notice, placeOf(notice))
  }
  const early = setTimeout(() => void tellHidden().catch(() => {}), 120_000)
  try {
    await work()
  } finally {
    clearTimeout(early)
    await tellHidden()
  }
}

/**
 * The window and the work in the background take turns, because two rounds at once could send the same message twice.
 * But Android can put either of them to sleep in the middle of its round, so nobody waits for longer than this.
 */
export async function inTurn<T>(patience: number, work: () => Promise<T>): Promise<T> {
  // The web view of an iPhone has no locks, and nothing works in the background there.
  if (!navigator.locks) return work()
  let hasBegun = false
  const begin = () => {
    hasBegun = true
    return work()
  }
  try {
    return await navigator.locks.request('round', { signal: AbortSignal.timeout(patience) }, begin)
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
