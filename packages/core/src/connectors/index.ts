import { later } from './later.ts'
import { messages, more, social, work } from './messages.ts'
import { notes } from './notes.ts'
import type { Connector } from './types.ts'

export const connectors: Connector[] = [
  ...messages,
  ...later,
  ...notes,
  ...work,
  ...social,
  ...more,
]

export const connectorOf = (id: string) => connectors.find((connector) => connector.id === id)
