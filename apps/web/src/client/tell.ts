import type { Client, Notice } from '@flugpost/core'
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
