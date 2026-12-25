import type { System } from './context.ts'
import { first } from './db.ts'

/**
 * Whether news have to wait for Wi-Fi, because nobody asked for them now and the person wants that on this phone. News
 * are feeds, emails, and pictures and teasers that are looked up ahead. What syncs, messages and an AI never wait.
 */
export async function waitsForWifi({ db, host, isUnasked }: System): Promise<boolean> {
  if (!isUnasked || !host.isOnWifi || (await host.isOnWifi())) return false
  // Only a phone tells its network, and it has one person.
  const sql = "SELECT 1 AS yes FROM settings WHERE key = 'wifiOnly' AND value = 'true'"
  return Boolean(await first(db, sql))
}

/** The same before each of many visits. Someone may leave the Wi-Fi in the middle, and then the rest waits too. */
export function untilWifiEnds(system: System): () => Promise<boolean> {
  let isOver = false
  return async () => {
    isOver ||= await waitsForWifi(system)
    return isOver
  }
}
