import type { Context } from '../context.ts'
import { readValue, saveValue } from '../settings.ts'
import { inTurn } from '../turns.ts'
import type { Sends, Values } from './types.ts'

/** A connector with what one person entered. The values can hold passwords, so they never leave the engine or sync. */
export interface Connection {
  id: string
  connector: string
  name: string
  values: Values
  sends: Sends
  createdAt: number
  /** When a choice was turned on later. What came before is not sent afterwards. */
  since?: Partial<Record<keyof Sends, number>>
}

export const connectionsKey = 'secret:connections'

export const readConnections = async ({ db, userId }: Pick<Context, 'db' | 'userId'>) =>
  (await readValue<Connection[]>(db, userId, connectionsKey)) ?? []

/** All connections are one value. So `change` gets them as they are now, and nothing long may happen in there. */
export async function changeConnections(
  context: Context,
  change: (list: Connection[]) => Connection[],
): Promise<void> {
  await inTurn(context, connectionsKey, async () =>
    saveValue(context, connectionsKey, change(await readConnections(context))),
  )
  context.changed('connections')
}
