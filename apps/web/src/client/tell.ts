import type { Client, Notice } from '@flugpost/core'
import { keepTold, placeOf, sortNotices, toldBefore } from '../app/notices.ts'

/** Tells about what the work on a phone has found while nobody saw the app. */
export async function tell(
  client: Client,
  note: (notice: Notice, path: string) => unknown,
): Promise<void> {
  const [settings, notices] = await Promise.all([
    client.call('settings.get', {}),
    client.call('notices.list', { status: 'new' }),
  ])
  const { fresh, told } = sortNotices(notices, settings, toldBefore())
  keepTold(told)
  if (!settings.notifications.channels.includes('app')) return
  for (const notice of fresh.slice(0, 8)) await note(notice, placeOf(notice))
}
