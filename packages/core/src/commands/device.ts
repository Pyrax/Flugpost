import { z } from 'zod'
import { type AiConfig, type Connection, readConfig, writeConfig } from '../ai/connections.ts'
import { problemOfDevice } from '../ai/device.ts'
import { providerOf } from '../ai/providers.ts'
import { command, UserError } from '../context.ts'
import { newId } from '../id.ts'
import { forgetTrouble } from './ai.ts'

const connectionOf = ({ connections }: AiConfig, provider: string) =>
  connections.find((connection) => connection.provider === provider)

const isUsed = ({ roles }: AiConfig, connection: Connection | undefined) =>
  Object.values(roles).some((role) => role && role.connection === connection?.id)

const look = command({
  summary: 'The AI that this phone brings along, whether it can be used and whether it is',
  effect: 'read',
  access: 'person',
  input: z.object({}),
  async run(context) {
    const ai = context.host.deviceAi
    // A question about data always has an answer, so there is a field for it.
    if (!ai) return { device: null }
    const [{ state, loaded, total, hasFailed }, config] = await Promise.all([
      ai.look(),
      readConfig(context, context.userId),
    ])
    const connection = connectionOf(config, ai.provider)
    return {
      device: {
        id: ai.provider,
        name: providerOf(ai.provider)?.name ?? ai.provider,
        state,
        /** How much of its model the phone has loaded, from 0 to 1. */
        progress: loaded && total ? Math.min(loaded / total, 1) : undefined,
        hasFailed,
        /** Only when it has something to do. */
        connection: isUsed(config, connection) ? connection?.id : undefined,
      },
    }
  },
})

const use = command({
  summary:
    'Let the AI of this phone write titles and short texts. A phone without its model loads it first.',
  effect: 'write',
  access: 'person',
  input: z.object({}),
  async run(context) {
    const ai = context.host.deviceAi
    const provider = ai && providerOf(ai.provider)
    if (!provider) throw new UserError('This AI is not available here.')
    const { state } = await ai.look()
    if (['off', 'old', 'never'].includes(state)) throw problemOfDevice('gone')
    if (state === 'missing') await ai.load()
    const config = await readConfig(context, context.userId)
    const known = connectionOf(config, provider.id)
    if (!isUsed(config, known)) {
      const connection = known ?? {
        id: newId(context.now()),
        provider: provider.id,
        name: provider.name,
      }
      await writeConfig(
        context,
        {
          ...config,
          connections: known ? config.connections : [...config.connections, connection],
          // It is too small for the assistant. Yes or no questions go to the AI for texts unless there is one for them.
          roles: { ...config.roles, texts: { connection: connection.id, model: '' } },
          textsWithoutPhone: config.roles.texts,
        },
        false,
      )
    }
    await forgetTrouble(context)
  },
})

export const deviceCommands = { 'ai.device': look, 'ai.useDevice': use }
