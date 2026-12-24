import { later } from './later.ts'
import { messages, more, social } from './messages.ts'
import { notes } from './notes.ts'
import { tables } from './tables.ts'
import type { Connector } from './types.ts'
import { security, work } from './work.ts'

export const connectors: Connector[] = [
  ...messages,
  ...later,
  ...notes,
  ...tables,
  ...work,
  ...security,
  ...social,
  ...more,
]

export const connectorOf = (id: string) => connectors.find((connector) => connector.id === id)
