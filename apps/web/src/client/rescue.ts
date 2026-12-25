import { storageTrouble } from '@flugpost/core/db'
import type { Rescued } from '@flugpost/core/rescue'
import { type InvokeArgs, type InvokeOptions, invoke } from '@tauri-apps/api/core'
import { platform } from '../app/platform.ts'
import { damage } from './damage.ts'
import { startWorker } from './engine.ts'
import { closeFront } from './front.ts'
import { deviceAi } from './phone-native.ts'
import { inTurn } from './tell.ts'

/** The disk has no room for a second database, and everything is as it was before. */
export class NoRoom extends Error {
  readonly megabytes: number
  constructor(size: number) {
    super('database or disk is full')
    // While both are there, the new one can take more than the old one, because it is written in small portions.
    this.megabytes = Math.ceil((size * 1.8) / 1e6)
  }
}

/** The app opens the new database from now on, also when a part of the damaged one is missing there. */
export async function finish(): Promise<void> {
  await invoke('db_done')
  damage.forget()
}

/** Moves the damaged database aside and brings what can still be read into a new one. */
export async function rescue(): Promise<Rescued> {
  // Whoever closes the app in this moment comes back here.
  if (damage.now() !== 'half') damage.keep('asked')
  // Rust knows best whether a rescue was interrupted. Then it goes on with the same file.
  const file = await invoke<string>('db_aside')
  damage.keep('half')
  // Home may show what is lost now.
  closeFront()
  // Android puts a page to sleep soon after the screen goes dark, and this can take minutes.
  const isPhone = platform().kind === 'phone'
  if (isPhone) void deviceAi.stayAwake(true)
  try {
    const { rescue } = await startWorker('rescue', (command, args, options) =>
      invoke(command, args as InvokeArgs, options as InvokeOptions),
    )
    // On Android, the page in the background also has this database.
    const rescued = await inTurn(12_000, () => rescue(file))
    await finish()
    return rescued
  } catch (error) {
    if (storageTrouble(error) !== 'full') throw error
    // Otherwise nobody could read anything until there is room, and half of the new one would take that room.
    const size = await invoke<number>('db_back')
    damage.keep('asked')
    throw new NoRoom(size)
  } finally {
    if (isPhone) void deviceAi.stayAwake(false)
  }
}
