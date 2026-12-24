import { z } from 'zod'
import { webAddress } from '../address.ts'
import { ask } from '../ai/ask.ts'
import {
  type AiConfig,
  type AiRole,
  type Connection,
  readConfig,
  readShared,
  writeConfig,
} from '../ai/connections.ts'
import { isOfPhone } from '../ai/device.ts'
import { listModels, usual } from '../ai/models.ts'
import { type Provider, providerOf, providers } from '../ai/providers.ts'
import { rewriteArticle } from '../ai/rewrite.ts'
import { tokensThisMonth, usageThisMonth } from '../ai/usage.ts'
import { htmlToText } from '../content/text.ts'
import { type Context, command, UserError } from '../context.ts'
import { newId } from '../id.ts'
import { assertOpen } from '../mail/privacy.ts'
import { readSettings, readTrouble, troubleKey, writeValue } from '../settings.ts'
import { articleCommands, wholeArticle } from './articles.ts'

const roles = z.enum(['texts', 'chat', 'decisions'])

const configOf = (context: Context, shared: boolean) =>
  shared ? readShared(context) : readConfig(context, context.userId)

/** Connections as interfaces see them. A key never leaves the engine again. */
const publicView = (config: AiConfig) => ({
  roles: config.roles,
  monthlyTokens: config.monthlyTokens ?? 0,
  connections: config.connections.map(({ key, ...connection }) => ({
    ...connection,
    hasKey: Boolean(key),
    /** The AI of the phone itself, see ai.device. */
    isDevice: isOfPhone(connection),
  })),
})

const available = (context: Context) =>
  providers.filter(({ kind }) =>
    kind === 'program'
      ? context.host.runProgram && context.role === 'owner'
      : // This one is there or not, and has commands of its own.
        kind !== 'device',
  )

const state = command({
  summary:
    'Which AI services are connected, which models are used for what, and how much was used this month',
  effect: 'read',
  input: z.object({}),
  async run(context) {
    const { db, userId } = context
    const [own, shared, used, usedShared, usage, ...troubles] = await Promise.all([
      readConfig(context, userId),
      readShared(context),
      tokensThisMonth(context, userId),
      tokensThisMonth(context, userId, true),
      usageThisMonth(context, userId),
      ...['ai', 'summaries'].map((step) => readTrouble(db, userId, step)),
    ])
    return {
      own: publicView(own),
      shared: publicView(shared),
      ready: { ...shared.roles, ...own.roles },
      /** Why the AI could not do its work in the background the last time. */
      trouble: troubles.find(Boolean)?.message,
      used,
      /** Of this, what the shared AI of the server was used for. It has a limit of its own. */
      usedShared,
      usage,
      providers: available(context).map(({ prefer: _, ...provider }) => ({
        ...provider,
        decisions: Boolean(provider.decisions),
      })),
    }
  },
})

/** Where the service is, when that is not the same for everyone. */
function addressOf(provider: Provider, typed?: string, account = ''): string | undefined {
  const address = typed ?? provider.baseUrl
  if (provider.kind !== 'program' && !address)
    throw new UserError('Enter the address of the service.')
  if (address?.includes('ACCOUNT_ID')) {
    const id = /\b[\da-f]{32}\b/i.exec(account)?.[0]
    if (!id) throw new UserError('Enter your account ID. It has 32 letters and numbers.')
    return provider.baseUrl?.replace('ACCOUNT_ID', id.toLowerCase())
  }
  // These programs show their address without the end that other apps need.
  return provider.privacy === 'local'
    ? typed?.replace(/(\/api(\/chat)?)?(\/v1(\/chat(\/completions)?)?)?\/*$/, '/v1')
    : typed
}

const addConnection = command({
  summary: 'Connect an AI service or an AI program on this computer',
  effect: 'write',
  access: 'person',
  input: z.object({
    provider: z.string(),
    name: z.string().trim().max(60).optional(),
    baseUrl: webAddress.optional(),
    account: z
      .string()
      .max(500)
      .optional()
      .describe('Cloudflare only: the account ID, or an address of the dashboard that contains it'),
    key: z
      .string()
      .trim()
      .max(500)
      // Examples show the key with this word in front.
      .transform((key) => key.replace(/^Bearer\s+/i, ''))
      .optional(),
    shared: z
      .boolean()
      .default(false)
      .describe('Administrators only: everyone on this server may use it'),
  }),
  async run(context, { shared, account, ...input }) {
    const provider = available(context).find(({ id }) => id === input.provider)
    if (!provider) throw new UserError('This AI is not available here.')
    if (shared && provider.kind === 'program')
      throw new UserError('A program is only for administrators and cannot be shared.')
    const baseUrl = addressOf(provider, input.baseUrl, account)
    if (provider.keyUrl && !input.key) throw new UserError('Enter the API key.')
    const connection: Connection = {
      ...input,
      ...(baseUrl ? { baseUrl } : {}),
      id: newId(context.now()),
      // Several services of one's own are told apart by their address.
      name:
        input.name || (provider.id === 'custom' && baseUrl ? new URL(baseUrl).host : provider.name),
    }
    const models = await listModels(context, provider, connection)
    if (provider.privacy === 'local' && models.length === 0)
      throw new UserError(`${provider.name} has no model yet that can write. Load one in it first.`)
    if (provider.kind === 'program') await tryOut(context, provider, connection)
    const config = await configOf(context, shared)
    const pick = (role: AiRole) => ({
      connection: connection.id,
      model: usual(provider, models, role),
    })
    const { texts } = config.roles
    const isPhone = config.connections.some(
      (entry) => entry.id === texts?.connection && isOfPhone(entry),
    )
    await writeConfig(
      context,
      {
        ...config,
        // Someone pays for what everyone uses, so it starts with a limit.
        monthlyTokens: config.monthlyTokens ?? (shared ? 1_000_000 : undefined),
        connections: [...config.connections, connection],
        roles: {
          texts: texts ?? pick('texts'),
          chat: config.roles.chat ?? pick('chat'),
          // Decision models cost money at some services, so a free setup is not changed without asking.
          decisions:
            config.roles.decisions ??
            (provider.decisions && provider.id !== 'openrouter' ? pick('decisions') : undefined),
        },
        textsWithoutPhone: config.textsWithoutPhone ?? (isPhone ? pick('texts') : undefined),
      },
      shared,
    )
    await forgetTrouble(context)
    return { id: connection.id, models }
  },
})

/** What went wrong with the connections of before says nothing about the ones of now. */
export async function forgetTrouble({ db, userId, now, changed }: Context) {
  await db.batch(
    ['ai', 'summaries'].map((step) => writeValue(userId, troubleKey(step), null, now())),
  )
  changed('ai')
}

async function tryOut(context: Context, provider: Provider, connection: Connection) {
  await ask(
    context,
    { provider, connection, model: provider.id === 'claude-code' ? 'haiku' : '' },
    {
      system: 'Answer with one word.',
      messages: [{ role: 'user', text: 'Say ready.' }],
      maxTokens: 20,
    },
  )
}

const removeConnection = command({
  summary: 'Disconnect an AI service and forget its key',
  effect: 'danger',
  access: 'person',
  input: z.object({ id: z.string(), shared: z.boolean().default(false) }),
  async run(context, { id, shared }) {
    const { textsWithoutPhone, ...config } = await configOf(context, shared)
    const removed = config.connections.find((entry) => entry.id === id)
    const connections = config.connections.filter((entry) => entry.id !== id)
    const isLeft = (role: { connection: string } | undefined) =>
      connections.some((entry) => entry.id === role?.connection)
    const roles: AiConfig['roles'] = Object.fromEntries(
      Object.entries(config.roles).filter(([, assignment]) => isLeft(assignment)),
    )
    const next: AiConfig = { ...config, connections, roles }
    if (isLeft(textsWithoutPhone)) {
      if (!removed || !isOfPhone(removed)) next.textsWithoutPhone = textsWithoutPhone
      else if (config.roles.texts && !roles.texts) roles.texts = textsWithoutPhone
    }
    await writeConfig(context, next, shared)
    await forgetTrouble(context)
  },
})

const models = command({
  summary: 'List the models of a connected AI service',
  effect: 'read',
  access: 'person',
  input: z.object({ id: z.string(), shared: z.boolean().default(false) }),
  async run(context, { id, shared }) {
    const config = await configOf(context, shared)
    const connection = config.connections.find((entry) => entry.id === id)
    const provider = connection && providerOf(connection.provider)
    if (!connection || !provider) throw new UserError('This connection no longer exists.', 404)
    return {
      models: await listModels(context, provider, connection),
      decisions: provider.decisions?.models ?? [],
    }
  },
})

const assign = command({
  summary: 'Choose which model does a job',
  effect: 'write',
  access: 'person',
  input: z.object({
    role: roles,
    connection: z.string().optional().describe('Leave out to switch this job off'),
    model: z.string().trim().max(200).default('').describe('Empty for the usual one'),
    shared: z.boolean().default(false),
  }),
  async run(context, { role, connection, model, shared }) {
    const { connections } = await configOf(context, shared)
    const chosen = connections.find(({ id }) => id === connection)
    const provider = chosen && providerOf(chosen.provider)
    if (chosen && isOfPhone(chosen) && role === 'chat')
      throw new UserError('The AI of a phone is too small for this.')
    const name =
      model || !provider
        ? model
        : usual(provider, await listModels(context, provider, chosen), role)
    const config = await configOf(context, shared)
    const next = { ...config.roles, [role]: connection ? { connection, model: name } : undefined }
    await writeConfig(context, { ...config, roles: next }, shared)
  },
})

const limitShared = command({
  summary: 'Set how many tokens each person may use a month with the shared AI, 0 for no limit',
  effect: 'write',
  access: 'owner',
  input: z.object({ monthlyTokens: z.number().int().min(0) }),
  async run(context, { monthlyTokens }) {
    await writeConfig(context, { ...(await readShared(context)), monthlyTokens }, true)
  },
})

const rewrite = command({
  summary:
    'Rewrite a whole article with AI: in another language, shorter, simpler or as main points. The original is kept.',
  effect: 'write',
  input: z.object({
    id: z.string(),
    style: z.enum(['translate', 'shorten', 'simplify', 'points']).default('shorten'),
    language: z.string().trim().max(40).optional(),
    wishes: z.string().trim().max(500).optional(),
  }),
  async run(context, { id, style, language, wishes }) {
    const { db, userId, now, changed } = context
    await assertOpen(context, id)
    const article = await wholeArticle(context, id)
    const { ai } = await readSettings(db, userId)
    const target = language || ai.language
    if (style === 'translate' && !target) throw new UserError('Choose a language first.')
    const { title, content, model, prompt } = await rewriteArticle(context, {
      title: article.change?.originalTitle ?? article.title,
      text: htmlToText(article.content),
      style,
      language: target,
      lang: article.lang,
      wishes,
    })
    await db.run(
      `INSERT INTO ai_texts (user_id, article_id, title, model, prompt, content, content_model, content_prompt, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, article_id) DO UPDATE SET title = coalesce(excluded.title, title),
        content = excluded.content, content_model = excluded.content_model, content_prompt = excluded.content_prompt, hidden = 0,
        -- From here on it follows the wishes of one person, so nobody else gets it.
        shared = 0`,
      [userId, id, title, model, prompt, content, model, prompt, now()],
    )
    changed('articles')
    return articleCommands['articles.get'].run(context, { id })
  },
})

export const aiCommands = {
  'ai.state': state,
  'ai.connect': addConnection,
  'ai.disconnect': removeConnection,
  'ai.models': models,
  'ai.assign': assign,
  'ai.limitShared': limitShared,
  'articles.rewrite': rewrite,
}
