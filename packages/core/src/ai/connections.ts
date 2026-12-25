import { type Context, type System, UserError } from '../context.ts'
import { first } from '../db.ts'
import { readValue, saveValue } from '../settings.ts'
import { type Provider, providerOf } from './providers.ts'

export interface Connection {
  id: string
  provider: string
  name: string
  baseUrl?: string
  key?: string
  /** What someone typed for a service that does not list its models. */
  model?: string
}

/** texts: titles and summaries. chat: the assistant and long summaries. decisions: quick yes or no questions. */
export type AiRole = 'texts' | 'chat' | 'decisions'

interface Assignment {
  connection: string
  model: string
}

export interface AiConfig {
  connections: Connection[]
  roles: Partial<Record<AiRole, Assignment>>
  /** Who writes texts again when the AI of the phone is switched off. */
  textsWithoutPhone?: Assignment
  /** For shared connections: how many tokens each person may use a month. */
  monthlyTokens?: number
}

/** The administrator of a server can share connections with everyone. They are stored under this name. */
const everyone = '*'
/** The prefix keeps keys out of every snapshot, export and AI chat. */
const key = 'secret:ai'

export const readConfig = async (system: System, userId: string): Promise<AiConfig> =>
  (await readValue<AiConfig>(system.db, userId, key)) ?? { connections: [], roles: {} }

export const readShared = (system: System) => readConfig(system, everyone)

/** What is shared belongs to the administrators. */
export function assertMine({ role }: Context, shared: boolean): void {
  if (shared && role !== 'owner') throw new UserError('Only an administrator can do this.', 403)
}

export async function writeConfig(
  context: Context,
  config: AiConfig,
  shared: boolean,
): Promise<void> {
  assertMine(context, shared)
  const userId = shared ? everyone : context.userId
  await saveValue({ ...context, userId }, key, config)
  // What is shared changes for everyone.
  if (shared) context.emit({ type: 'changed', topics: ['ai'] })
  else context.changed('ai')
}

export interface Service {
  provider: Provider
  connection: Connection
}

export interface Model extends Service {
  model: string
  /** The connection belongs to the administrator, who can limit it. */
  shared?: boolean
}

/** Programs run with the account that is signed in on the server, so there they are for administrators only. */
async function mayRunPrograms({ db, host }: System, userId: string): Promise<boolean> {
  if (!host.runProgram) return false
  if (host.kind !== 'server') return true
  const user = await first<{ role: string }>(db, 'SELECT role FROM users WHERE id = ?', [userId])
  return user?.role === 'owner'
}

/** The model for a job: the person's own choice first, then what the administrator shared. */
export async function modelFor(
  system: System,
  userId: string,
  role: AiRole,
): Promise<Model | undefined> {
  const configs = await Promise.all([readConfig(system, userId), readShared(system)])
  for (const [index, config] of configs.entries()) {
    const shared = index === 1
    const assignment = config.roles[role]
    const connection = config.connections.find(({ id }) => id === assignment?.connection)
    const provider = connection && providerOf(connection.provider)
    if (!assignment || !connection || !provider) continue
    if (provider.kind === 'program' && !(await mayRunPrograms(system, userId))) continue
    return { provider, connection, model: assignment.model, shared }
  }
  return undefined
}
