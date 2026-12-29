import { z } from 'zod'
import { webAddress } from '../address.ts'
import { ask } from '../ai/ask.ts'
import {
  type AiConfig,
  type AiRole,
  assertMine,
  type Connection,
  readConfig,
  readShared,
  writeConfig,
} from '../ai/connections.ts'
import { isOfPhone } from '../ai/device.ts'
import { listModels, noList, usual } from '../ai/models.ts'
import { type Provider, providerOf, providers } from '../ai/providers.ts'
import { isWrittenIn, type Rewritten, rewriteArticle } from '../ai/rewrite.ts'
import { restOf, translationFor } from '../ai/translate.ts'
import { tokensThisMonth, usageThisMonth } from '../ai/usage.ts'
import { onlyLast, stopWish } from '../ai/wishes.ts'
import { htmlToText } from '../content/text.ts'
import { shownText } from '../content/whole.ts'
import { type Context, command, UserError } from '../context.ts'
import { newId } from '../id.ts'
import { wholeArticle } from '../loading.ts'
import { assertOpen } from '../mail/privacy.ts'
import { chooseOriginal } from '../originals.ts'
import { readSettings, readTrouble, troubleKey, writeValue } from '../settings.ts'
import { titleAt } from '../versions.ts'
import { type Article, articleCommands } from './articles.ts'
import { assertKnown } from './marking.ts'

const roles = z.enum(['texts', 'chat', 'decisions'])

/** Two connections of the same service are told apart by a number. */
function numbered(config: AiConfig): AiConfig {
  const names = new Set<string>()
  const connections = config.connections.map((connection) => {
    let { name } = connection
    for (let n = 2; names.has(name); n++) name = `${connection.name} ${n}`
    names.add(name)
    return { ...connection, name }
  })
  return { ...config, connections }
}

const configOf = async (context: Context, shared: boolean) =>
  numbered(await (shared ? readShared(context) : readConfig(context, context.userId)))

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

function available({ host, role }: Context): Provider[] {
  const list = providers.filter(({ kind }) =>
    kind === 'program'
      ? host.runProgram && role === 'owner'
      : // This one is there or not, and has commands of its own.
        kind !== 'device',
  )
  if (host.kind !== 'phone') return list
  // A phone needs a computer for these, so they come after what works by itself.
  const isLocal = ({ privacy }: Provider) => Number(privacy === 'local')
  return list.toSorted((a, b) => isLocal(a) - isLocal(b))
}

const state = command({
  summary:
    'Which AI services are connected, which models are used for what, and how much was used this month',
  effect: 'read',
  input: z.object({}),
  async run(context) {
    const { db, userId } = context
    const [own, shared, used, usedShared, usage, ...troubles] = await Promise.all([
      configOf(context, false),
      configOf(context, true),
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
  // These programs show their address without the end that other apps need. Of a computer at home, people often know
  // only the numbers, and then it is the usual port.
  return provider.privacy === 'local'
    ? typed
        ?.replace(/(\/api(\/chat)?)?(\/v1(\/chat(\/completions)?)?)?\/*$/, '/v1')
        .replace(/^(http:\/\/[\d.]+)(?=\/)/, `$1:${new URL(provider.baseUrl ?? typed).port}`)
    : typed
}

const connecting = z.object({
  id: z
    .string()
    .optional()
    .describe('The connection to change. It keeps its jobs, and whatever is left out here'),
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
    // Examples show the key with this word in front. Signs that nobody sees come along from some pages.
    .transform((key) => key.replace(/^Bearer\s+/i, '').replace(/[\s\p{Cf}]/gu, ''))
    // Nothing else can be sent, and the service would seem to be out of reach.
    .refine(
      (key) => /^[!-~]*$/.test(key),
      'This key contains a sign that no key has. Copy it again at the service.',
    )
    .optional(),
  model: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe('The name of a model, for a service that does not list what it has'),
  shared: z
    .boolean()
    .default(false)
    .describe('Administrators only: everyone on this server may use it'),
})

/** The connection as someone typed it. What they left out stays as it was in `old`. */
function connectionOf(
  context: Context,
  provider: Provider,
  { account, shared: _, ...typed }: z.output<typeof connecting>,
  old?: Connection,
): Connection {
  const isSame = old && !typed.baseUrl && !account
  const baseUrl = isSame ? old.baseUrl : addressOf(provider, typed.baseUrl, account)
  const key = typed.key || old?.key
  if (provider.keyUrl && !key) throw new UserError('Enter the API key.')
  // Several services of one's own are told apart by their address.
  const usualName = provider.id === 'custom' && baseUrl ? new URL(baseUrl).host : provider.name
  return {
    id: old?.id ?? newId(context.now()),
    provider: provider.id,
    name: typed.name || (old?.baseUrl === baseUrl && old?.name) || usualName,
    baseUrl,
    key,
    model: (typed.model ?? old?.model) || undefined,
  }
}

/** The model that someone typed at first may be gone by now, so the one that has a job stands for it. */
function connectionAtWork({ connections, roles }: AiConfig, id?: string): Connection | undefined {
  const found = connections.find((entry) => entry.id === id)
  const job = Object.values(roles).find((role) => role?.connection === id && role.model)
  return found?.model && job ? { ...found, model: job.model } : found
}

/** Finds out whether a connection works, and which models it has. */
async function tryConnection(context: Context, provider: Provider, connection: Connection) {
  const models = await listModels(context, provider, connection)
  if (provider.privacy === 'local' && models.length === 0)
    throw new UserError(`${provider.name} has no model yet that can write. Load one in it first.`)
  if (provider.id === 'custom' && models.length === 0) throw new UserError(noList)
  if (provider.kind !== 'program' && !connection.model) return models
  const model = connection.model ?? (provider.id === 'claude-code' ? 'haiku' : '')
  await ask(
    context,
    { provider, connection, model },
    {
      system: 'Answer with one word.',
      messages: [{ role: 'user', text: 'Say ready.' }],
      maxTokens: 20,
    },
  )
  return models
}

/** Adds a connection. It gets the jobs that nothing does yet. */
function withConnection(
  config: AiConfig,
  provider: Provider,
  connection: Connection,
  models: string[],
): AiConfig {
  const pick = (role: AiRole) => ({
    connection: connection.id,
    model: connection.model ?? usual(provider, models, role),
  })
  const { texts, chat, decisions } = config.roles
  const isPhone = config.connections.some(
    (entry) => entry.id === texts?.connection && isOfPhone(entry),
  )
  return {
    ...config,
    connections: [...config.connections, connection],
    roles: {
      texts: texts ?? pick('texts'),
      chat: chat ?? pick('chat'),
      // Decision models cost money at some services, so a free setup is not changed without asking.
      decisions:
        decisions ??
        (provider.decisions && provider.id !== 'openrouter' ? pick('decisions') : undefined),
    },
    textsWithoutPhone: config.textsWithoutPhone ?? (isPhone ? pick('texts') : undefined),
  }
}

const addConnection = command({
  summary:
    'Connect an AI service or an AI program on this computer, or change the key or address of one',
  effect: 'write',
  access: 'person',
  input: connecting,
  async run(context, input) {
    const { shared, id } = input
    // Otherwise, someone could send the key that everyone uses to an address of their own.
    assertMine(context, shared)
    const old = connectionAtWork(await configOf(context, shared), id)
    if (id && !old) throw new UserError('This connection no longer exists.', 404)
    const provider = available(context).find((entry) => entry.id === input.provider)
    if (!provider || (old && old.provider !== provider.id))
      throw new UserError('This AI is not available here.')
    if (shared && provider.kind === 'program')
      throw new UserError('A program is only for administrators and cannot be shared.')
    const connection = connectionOf(context, provider, input, old)
    const models = await tryConnection(context, provider, connection)
    const config = await configOf(context, shared)
    const next = numbered(
      old
        ? {
            ...config,
            connections: config.connections.map((entry) => (entry.id === id ? connection : entry)),
          }
        : withConnection(config, provider, connection, models),
    )
    // Someone pays for what everyone uses, so it starts with a limit.
    next.monthlyTokens ??= shared ? 1_000_000 : undefined
    await writeConfig(context, next, shared)
    await forgetTrouble(context)
    const name = next.connections.find((entry) => entry.id === connection.id)?.name ?? ''
    return { id: connection.id, name, models }
  },
})

/** What went wrong with the connections and settings of before says nothing about the ones of now. */
export async function forgetTrouble({ db, userId, now, changed }: Context) {
  await db.batch(
    ['ai', 'summaries'].map((step) => writeValue(userId, troubleKey(step), null, now())),
  )
  changed('ai')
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
    await forgetTrouble(context)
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

/** Keeps what an AI has written about an article, as a whole or only its title. */
async function save(
  context: Context,
  { id, full, teaser, editedAt }: Article,
  { content, model, prompt, ...written }: Omit<Rewritten, 'content'> & { content: string | null },
): Promise<void> {
  const { db, userId, now } = context
  const { editedAt: newest } = await articleCommands['articles.get'].run(context, { id })
  const isEdited = newest !== null && newest !== editedAt
  // Lists would show a title that the website may just have taken back.
  const title = isEdited ? null : written.title
  if (title === null && content === null) return
  await db.run(
    `INSERT INTO ai_texts (user_id, article_id, title, model, prompt, content, content_model, content_prompt, content_is_start, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, article_id) DO UPDATE SET title = coalesce(excluded.title, title),
      -- These tell where the title comes from.
      model = CASE WHEN excluded.title IS NULL OR excluded.title = title THEN model ELSE excluded.model END,
      prompt = CASE WHEN excluded.title IS NULL OR excluded.title = title THEN prompt ELSE excluded.prompt END,
      reason = CASE WHEN excluded.title IS NULL OR excluded.title = title THEN reason END,
      content_is_start = CASE WHEN excluded.content IS NULL THEN content_is_start ELSE excluded.content_is_start END,
      content = coalesce(excluded.content, content), content_model = coalesce(excluded.content_model, content_model),
      content_prompt = coalesce(excluded.content_prompt, content_prompt),
      created_at = CASE WHEN excluded.content IS NULL AND content IS NOT NULL THEN created_at ELSE excluded.created_at END,
      -- A new title follows the wishes of one person, so nobody else gets it.
      shared = CASE WHEN excluded.title IS NULL THEN shared ELSE 0 END`,
    [
      ...[userId, id, title, model, prompt, content, content && model, content && prompt],
      Number(!full && teaser === undefined),
      // What the website has edited in the meantime is not in it.
      isEdited ? newest - 1 : now(),
    ],
  )
}

const textOf = (article: Article) => ({
  title: article.change?.originalTitle ?? article.title,
  text: htmlToText(shownText(article)),
  lang: article.lang,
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
    const read = () => articleCommands['articles.get'].run(context, { id })
    const what = JSON.stringify([style, language, wishes])
    const last = await onlyLast(ofPerson(context, id), what, async (signal) => {
      await assertOpen(context, id)
      const article = await wholeArticle(context, id)
      const { ai } = await readSettings(db, userId)
      const target = language || ai.language
      if (style === 'translate' && !target) throw new UserError('Choose a language first.')
      const wish = { ...textOf(article), style, language: target, wishes, signal }
      // From the title alone, an AI would make something up. It can still translate the title.
      if (style !== 'translate' && !wish.text.trim())
        throw new UserError('This article has no text that AI could rewrite.')
      const work = rewriteArticle(context, wish).then(({ content, ...written }) => {
        signal.throwIfAborted()
        return save(context, article, { ...written, content: content || null })
      })
      const isOver = () => {}
      rewriting.set(userId, work.then(isOver, isOver))
      await work
      // Whoever asks for a new version wants to see it.
      await db.batch([chooseOriginal(userId, id, false, now())])
      changed('articles')
      return read()
    })
    return last ?? read()
  },
})

const stopRewrite = command({
  summary: 'Stop to rewrite an article. The version that is there stays',
  effect: 'write',
  access: 'person',
  input: z.object({ id: z.string() }),
  run: async (context, { id }) => stopWish(ofPerson(context, id)),
})

const showOriginal = command({
  summary:
    'Show the original title and summary of an article instead of the AI version, or the other way round',
  effect: 'write',
  input: z.object({ id: z.string(), original: z.boolean() }),
  async run(context, { id, original }) {
    const { db, userId, now, changed } = context
    await assertKnown(context, id)
    await db.batch([chooseOriginal(userId, id, original, now())])
    changed('articles')
  },
})

/** Who asks for a translation that is being written waits for the same one. */
const translating = new Map<string, Promise<Article>>()

/** The translations that someone has on the screen. */
const open = new Set<string>()

/** What each person asked for last. A phone does one thing at a time, and that comes first. */
const rewriting = new Map<string, Promise<void>>()

const ofPerson = ({ userId }: Context, id: string) => `${userId} ${id}`

const translate = command({
  summary: 'Translate an article that someone has just opened, if the settings say so',
  effect: 'write',
  access: 'person',
  input: z.object({ id: z.string() }),
  run(context, { id }) {
    const key = ofPerson(context, id)
    open.add(key)
    const now = translating.get(key)
    if (now) return now
    const work = translateOpened(context, id).finally(() => {
      translating.delete(key)
      open.delete(key)
    })
    translating.set(key, work)
    return work
  },
})

const leave = command({
  summary:
    'Stop to translate an article that nobody reads any more. What is finished stays for later',
  effect: 'write',
  access: 'person',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    open.delete(ofPerson(context, id))
  },
})

/** Whether an article has a title in this language, which is not from before an edit. */
async function isTitled(
  { db, userId }: Context,
  { id, change }: Article,
  language: string,
): Promise<boolean> {
  if (!change?.title || !isWrittenIn(language, change.prompt)) return false
  if (!change.isOutdated) return true
  return (await titleAt(db, userId, id, change.createdAt)) === change.originalTitle
}

/** All of an article, or its rest when only what the feed sent is translated. */
async function translateOpened(context: Context, id: string): Promise<Article> {
  const { userId, changed, emit } = context
  const read = () => articleCommands['articles.get'].run(context, { id })
  // The page has loaded the whole article already, when the person wants that.
  const article = await read()
  const { change } = article
  const translation = article.translateInto && (await translationFor(context, id))
  if (!translation) return article
  const { language, wishes } = translation
  const begun = change?.lacksRest && !change.isOutdated ? `${change.content}\n\n` : ''
  // The lists show this title already, so it stays the same here.
  const keepsTitle = begun !== '' || (await isTitled(context, article, language))
  const wish = { ...textOf(article), style: 'translate' as const, language, wishes, keepsTitle }
  if (begun) wish.text = restOf(article)
  const isOther = ({ change: now }: Article) => now?.content && now.content !== change?.content
  let newTitle: string | undefined
  let titled: Promise<unknown> | undefined
  const work = rewriteArticle(context, wish, {
    onTitle(title) {
      newTitle = title.title ?? undefined
      titled = save(context, article, { ...title, content: null }).then(() => changed('articles'))
      return titled
    },
    onText: (text) =>
      emit({ type: 'translation', articleId: id, title: newTitle, text: begun + text, userId }),
    async isWanted() {
      await rewriting.get(userId)
      return open.has(ofPerson(context, id)) && !isOther(await read())
    },
  })
  await work.catch(() => {})
  await titled
  // In the meantime, the person may have asked for another version. That one stays.
  const now = await read()
  if (isOther(now)) return now
  const written = await work
  await save(context, article, { ...written, content: begun + written.content })
  changed('articles')
  return read()
}

export const aiCommands = {
  'ai.state': state,
  'ai.connect': addConnection,
  'ai.disconnect': removeConnection,
  'ai.models': models,
  'ai.assign': assign,
  'ai.limitShared': limitShared,
  'articles.rewrite': rewrite,
  'articles.stopRewrite': stopRewrite,
  'articles.translate': translate,
  'articles.leave': leave,
  'articles.showOriginal': showOriginal,
}
