import type { Client } from '@flugpost/core'

/** Quiet hours and daily summaries need to know when it is night here, also after a journey. */
export async function followTimeZone(client: Client): Promise<void> {
  const { timeZone } = await client.call('settings.get', {})
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (here && here !== timeZone) await client.call('settings.update', { timeZone: here })
}
