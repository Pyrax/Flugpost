import type { Context } from '../context.ts'
import { readValue, saveValue } from '../settings.ts'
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

const key = 'secret:connections'

export const readConnections = async ({ db, userId }: Pick<Context, 'db' | 'userId'>) =>
  (await readValue<Connection[]>(db, userId, key)) ?? []

export async function writeConnections(context: Context, list: Connection[]): Promise<void> {
  await saveValue(context, key, list)
  context.changed('connections')
}
