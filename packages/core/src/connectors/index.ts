import { automation } from './automation.ts'
import { chats } from './chats.ts'
import { files } from './files.ts'
import { issues } from './issues.ts'
import { later } from './later.ts'
import { notes } from './notes.ts'
import { push } from './push.ts'
import { security } from './security.ts'
import { social } from './social.ts'
import { tables } from './tables.ts'
import type { Connector } from './types.ts'
import { work } from './work.ts'

export const connectors: Connector[] = [
  ...chats,
  ...push,
  ...later,
  ...files,
  ...notes,
  ...tables,
  ...work,
  ...issues,
  ...security,
  ...social,
  ...automation,
]

export const connectorOf = (id: string) => connectors.find((connector) => connector.id === id)
