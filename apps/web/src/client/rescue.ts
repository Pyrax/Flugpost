import type { Rescued } from '@flugpost/core/rescue'
import { type InvokeArgs, type InvokeOptions, invoke } from '@tauri-apps/api/core'
import { damage } from './damage.ts'
import { startWorker } from './engine.ts'
import { closeFront } from './front.ts'
import { inTurn } from './tell.ts'

/** Moves the damaged database aside and brings what can still be read into a new one. */
export async function rescue(): Promise<Rescued> {
  const known = damage.now()
  // An interrupted rescue goes on with the same file.
  const isMoved = known && known !== 'gone' && known !== 'asked'
  // Whoever closes the app in this moment comes back here.
  if (!isMoved) damage.keep('asked')
  const file = isMoved ? known : await invoke<string>('db_aside')
  damage.keep(file)
  // Home may show what is lost now.
  closeFront()
  const { rescue } = await startWorker('rescue', (command, args, options) =>
    invoke(command, args as InvokeArgs, options as InvokeOptions),
  )
  // On Android, the page in the background also has this database.
  const rescued = await inTurn(12_000, () => rescue(file))
  damage.forget()
  return rescued
}
