import { type Context, type Host, UserError } from '../context.ts'
import { problemOf } from './answer.ts'
import { connect } from './anthropic.ts'
import type { AiRole, Connection, Service } from './connections.ts'
import { detailOf, headersOf, urlBeside, urlOf } from './openai.ts'
import type { Provider } from './providers.ts'

/** The models of a service that can write. This also shows whether the address and the key are right. */
export async function listModels(
  context: Context,
  known: Provider,
  connection: Connection,
): Promise<string[]> {
  // In a list it is “Another service”, but not when something is said about it.
  const provider = known.id === 'custom' ? { ...known, name: 'The service' } : known
  if (provider.id === 'claude-code') return ['haiku', 'sonnet', 'opus']
  if (provider.kind === 'program' || provider.kind === 'device') return []
  const target = { provider, connection }
  try {
    if (provider.id === 'cloudflare') return await listCloudflare(context, target)
    if (provider.id === 'ollama') return await listOllama(context, target)
    if (provider.kind === 'anthropic') return await listClaude(context, target)
    const own = provider.id === 'lm-studio' && (await listLmStudio(context, target))
    if (own) return own
    const { model } = connection
    const list = await listOpenAi(context, target).catch((error) => {
      // Whoever typed a model knows that this service does not list them.
      if (model) return []
      throw error
    })
    return list.length > 0 || !model ? list : [model]
  } catch (error) {
    if (error instanceof UserError) throw error
    const { status, apiMessage } = error as { status?: number; apiMessage?: string | null }
    if (status) throw refusal(provider, status, apiMessage ?? '')
    throw new UserError(unreachable(provider, context.host.kind))
  }
}

/** The model for people who do not choose one. */
export function usual({ decisions, prefer }: Provider, models: string[], role: AiRole): string {
  if (role === 'decisions' && decisions)
    return decisions.models.find((model) => models.includes(model)) ?? decisions.models[0] ?? ''
  for (const wish of (role === 'chat' && prefer.chat) || prefer.texts) {
    const match = models.find((model) => wish.test(model))
    if (match) return match
  }
  return models[0] ?? ''
}

async function listClaude(context: Context, target: Service): Promise<string[]> {
  const client = await connect(context, target)
  const models: string[] = []
  for await (const model of client.models.list({ limit: 100 })) models.push(model.id)
  return models
}

/** An address may take the question and never answer it, such as the one of a computer that sleeps. */
const asking = (target: Service) => ({
  headers: headersOf(target),
  signal: AbortSignal.timeout(20_000),
})

async function request({ host }: Context, target: Service, url: string): Promise<Response> {
  const response = await host.fetch(url, asking(target))
  if (!response.ok) throw refusal(target.provider, response.status, await detailOf(response))
  return response
}

/** What Together calls its models that cannot write. */
const noText = ['image', 'embedding', 'moderation', 'rerank', 'audio', 'transcribe', 'video']

async function listOpenAi(context: Context, target: Service): Promise<string[]> {
  const { provider } = target
  if (provider.checkUrl) {
    const { host } = context
    const check = await host.fetch(provider.checkUrl, asking(target)).catch(() => undefined)
    if (check?.status === 401 || check?.status === 403) throw refusal(provider, check.status)
  }
  const response = await request(context, target, urlOf(target, '/models'))
  const body = (await jsonOf(response, provider)) as
    | { data?: { id: string; type?: string }[]; error?: unknown }
    | { id: string }[]
  // Together sends the list without anything around it.
  if (Array.isArray(body)) return namesIn(body)
  // LM Studio answers 200 with an error to an address it does not know.
  if (body.error) throw strange(provider)
  return namesIn(body.data ?? [])
}

const strange = ({ name }: Provider) =>
  new UserError(`${name} answered, but not like an AI. Check the address.`)

const jsonOf = (response: Response, provider: Provider): Promise<unknown> =>
  response.json().catch((error) => {
    throw error instanceof SyntaxError ? strange(provider) : error
  })

const namesIn = (list: { id: string; type?: string }[]): string[] =>
  list
    .filter(({ type }) => !noText.includes(type ?? ''))
    .map(({ id }) => id.replace(/^models\//, ''))

/** What Cloudflare counts as text generation, but only judges a text or takes facts out of it. */
const noWriter = /\/(clef|clairic|llama-guard)\b/

/** Cloudflare does not list its models in the OpenAI format: /ai/v1/models answers 405. */
async function listCloudflare(context: Context, target: Service): Promise<string[]> {
  const url = urlBeside(target, '/models/search?task=Text%20Generation&per_page=100')
  const response = await request(context, target, url)
  const { result } = (await response.json()) as { result?: { name: string }[] }
  return (result ?? []).map(({ name }) => name).filter((name) => !noWriter.test(name))
}

/** Only Ollama's own list says what a model can do, and whether it runs at ollama.com instead of here. */
async function listOllama(context: Context, target: Service): Promise<string[]> {
  const response = await request(context, target, urlBeside(target, '/api/tags'))
  const { models } = (await jsonOf(response, target.provider)) as {
    models?: { name: string; remote_host?: string; capabilities?: string[] }[] | null
  }
  if (models === undefined) throw strange(target.provider)
  return (models ?? [])
    .filter(
      ({ name, remote_host, capabilities }) =>
        !remote_host &&
        // Older versions do not say what a model can do.
        (capabilities?.includes('completion') ?? !/embed|minilm|\bbge-|paraphrase/.test(name)),
    )
    .map(({ name }) => name)
}

/**
 * In the OpenAI format LM Studio lists all that was ever downloaded. Its own list tells what can write and what is
 * loaded. Nothing for versions before 0.4, which do not have it.
 */
async function listLmStudio({ host }: Context, target: Service): Promise<string[] | undefined> {
  const response = await host.fetch(urlBeside(target, '/api/v1/models'), asking(target))
  const { models } = (response.ok ? await response.json().catch(() => ({})) : {}) as {
    models?: { type: string; key: string; loaded_instances?: unknown[] }[]
  }
  return models
    ?.filter(({ type }) => type === 'llm')
    .sort((a, b) => (b.loaded_instances?.length ?? 0) - (a.loaded_instances?.length ?? 0))
    .map(({ key }) => key)
}

/** What to check when nothing answered. A server asks from its own connection, not from the one of the person. */
function unreachable({ id, name, privacy, baseUrl }: Provider, host: Host['kind']): string {
  const isServer = host === 'server'
  if (privacy === 'local') {
    if (isServer)
      return `${name} does not answer. It has to run on this server, or the address has to lead to it.`
    if (host === 'phone')
      return `${name} does not answer. Is it running on your computer, and are both in the same Wi-Fi?`
    return id === 'lm-studio'
      ? `${name} does not answer. Open Developer in it and switch on “Start server”.`
      : `${name} does not answer. Is it running on this computer?`
  }
  if (!baseUrl) return `${name} could not be reached. Check the address.`
  return `${name} could not be reached.${isServer ? '' : ' Check your connection.'}`
}

export const noList =
  'The service does not say which models it has. Check the address, or enter the name of a model.'

/** Why a service did not list its models. It did answer, so nobody has to check their connection. */
function refusal({ id, name }: Provider, status: number, detail = ''): UserError {
  if (id === 'cloudflare' && [400, 401, 403, 404].includes(status))
    return new UserError(
      'Cloudflare did not accept this key for this account ID. Copy both again, and give the key the right to use Workers AI.',
    )
  if (id === 'custom' && (status === 404 || status === 405)) return new UserError(noList)
  if (id === 'ollama' && status === 403)
    return new UserError(
      'Ollama does not answer under this name. Start it with OLLAMA_HOST=0.0.0.0, or let the proxy send localhost:11434 as the host.',
    )
  if ((status === 401 || status === 403) && !/\bmissing scopes\b/i.test(detail))
    return new UserError(`${name} did not accept the key.`)
  return problemOf(status, detail)
}
