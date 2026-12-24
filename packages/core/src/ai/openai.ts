import type { System } from '../context.ts'
import { isRecord } from '../fields.ts'
import {
  type Answer,
  brokenOff,
  estimate,
  parseJson,
  problemOf,
  type Question,
  readAnswer,
  reported,
  send,
  type ToolCall,
} from './answer.ts'
import type { Model, Service } from './connections.ts'

interface Delta {
  content?: string | { type?: string; text?: string }[] | null
  reasoning_content?: string | null
  tool_calls?: {
    index?: number
    id?: string
    function?: { name?: string; arguments?: string }
    extra_content?: unknown
  }[]
}

interface Chunk {
  choices?: { delta?: Delta; message?: Delta; finish_reason?: string | null }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
    cost?: number
  } | null
  error?: { message?: string | null } | string
}

export const headersOf = ({ connection }: Service): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...(connection.key ? { Authorization: `Bearer ${connection.key}` } : {}),
})

/** The examples of many services show the whole address, so its end may be there already. */
export const urlOf = ({ connection, provider }: Service, path: string) =>
  (connection.baseUrl || provider.baseUrl || '').replace(/(\/chat\/completions)?\/*$/, '') + path

/** Cloudflare, Ollama and LM Studio have more beside the address that is like the one of OpenAI. */
export const urlBeside = (target: Service, path: string) =>
  urlOf(target, '').replace(/\/v1$/, '') + path

/** Models of OpenAI that think, also behind an address or a router of one's own. */
const gpt = /(^|\/)(gpt-[5-9]|o\d)/
/** Of these, the ones that can stop. They take no tools while they think. The others refuse "none" or do not need it. */
const gptThatStops = /(^|\/)gpt-(5\.6(-(luna|sol|terra))?|6-(luna|sol)|6\.1-terra)$/
/** Models at Mistral that cannot stop thinking. Older ones refuse the setting. */
const mistralThatThinks = /^(mistral-(large-(latest|4)|5-|flash-|nano-)|(zai-)?glm-)/

/** Many models think before they write. That counts as part of the answer, so short ones stayed empty. */
function thinkLess(target: Model): object {
  const { provider, model } = target
  if (provider.id === 'openrouter' && isFree(model)) return { reasoning: { effort: 'low' } }
  if (provider.id === 'mistral' && mistralThatThinks.test(model)) return { reasoning_effort: 'low' }
  if (provider.id === 'cloudflare') {
    if (/\/(gemma-4-|glm-4\.7-|qwen3\.8-|deepseek-v4)/.test(model))
      return { chat_template_kwargs: { enable_thinking: false } }
    // These cannot stop, only think less.
    return /\/(gpt-oss-|glm-5\.3)/.test(model) ? { reasoning_effort: 'low' } : {}
  }
  if (['openai', 'custom'].includes(provider.id) && gptThatStops.test(model))
    return { reasoning_effort: 'none' }
  return urlOf(target, '').includes('//api.deepseek.com') ? { thinking: { type: 'disabled' } } : {}
}

const isFree = (model: string) => /(^openrouter\/|:)free$/.test(model)

/** How much a model may write, with room for its thoughts where they cannot be switched off. */
function lengthOf({ provider, model }: Model, maxTokens: number): object {
  // OpenAI renamed this field for its own models. Everyone else kept the old name.
  if (provider.id === 'openai' || (provider.id === 'custom' && gpt.test(model)))
    return { max_completion_tokens: gpt.test(model) ? Math.max(maxTokens, 8000) : maxTokens }
  if (provider.id === 'openrouter' && isFree(model)) return { max_tokens: maxTokens + 16_000 }
  const thinks = ['gemini', 'mistral', 'lm-studio'].includes(provider.id)
  return { max_tokens: thinks ? Math.max(maxTokens, 8000) : maxTokens }
}

export const toolsOf = ({ tools }: Question): object =>
  tools?.length
    ? {
        tools: tools.map(({ name, description, schema }) => ({
          type: 'function',
          function: { name, description, parameters: schema },
        })),
      }
    : {}

/** The chat completions format, which OpenRouter, LM Studio, Gemini, Mistral and many others share. */
export async function askOpenAi(
  system: System,
  target: Model,
  question: Question,
): Promise<Answer> {
  const response = await send(system, urlOf(target, '/chat/completions'), {
    method: 'POST',
    headers: headersOf(target),
    body: JSON.stringify({
      model: target.model,
      ...lengthOf(target, question.maxTokens),
      ...thinkLess(target),
      messages: [{ role: 'system', content: question.system }, ...toMessages(target, question)],
      ...toolsOf(question),
      ...(question.onText ? { stream: true, stream_options: { include_usage: true } } : {}),
    }),
    signal: question.signal,
  })
  if (!response.ok) throw problemOf(response.status, await detailOf(response))

  const parts = new Parts()
  if (response.headers.get('content-type')?.includes('event-stream') && response.body) {
    for await (const line of linesOf(response.body, question.onSign)) {
      const data = line.startsWith('data:') ? line.slice(5).trim() : ''
      if (!data || data === '[DONE]') continue
      const part = parseJson(data)
      if (!isRecord(part)) throw brokenOff()
      parts.take(part, question.onText)
    }
  } else parts.take(await readAnswer(response), question.onText)

  const { text, thoughts, calls, usage, isCut } = parts
  return {
    text,
    isCut,
    calls: calls.filter(Boolean).map(
      ({ id, name, json, extra }, index): ToolCall => ({
        id: id || `call-${index}`,
        name,
        input: parseJson(json || '{}'),
        ...(extra ? { extra } : {}),
      }),
    ),
    usage: usage
      ? {
          input: usage.prompt_tokens ?? 0,
          // Gemini counts its thoughts only in the total.
          output: Math.max(
            usage.completion_tokens ?? 0,
            (usage.total_tokens ?? 0) - (usage.prompt_tokens ?? 0),
          ),
          cost: usage.cost,
        }
      : estimate(question, text),
    ...(thoughts === undefined ? {} : { raw: { model: target.model, content: thoughts } }),
  }
}

/** Puts an answer together, whether it arrives as a whole or in parts. */
class Parts {
  text = ''
  thoughts: string | undefined
  isCut = false
  usage: Chunk['usage']
  calls: { id: string; name: string; json: string; extra?: unknown }[] = []

  take({ error, usage, choices }: Chunk, onText: Question['onText']) {
    if (error) throw reported('The AI service', typeof error === 'string' ? error : error.message)
    if (usage) this.usage = usage
    const choice = choices?.[0]
    // Mistral ends an answer like this when it had to break it off.
    if (choice?.finish_reason === 'error') throw brokenOff()
    if (choice?.finish_reason === 'length') this.isCut = true
    const delta = choice?.delta ?? choice?.message
    const words = wordsOf(delta?.content)
    if (words) {
      this.text += words
      onText?.(words)
    }
    if (typeof delta?.reasoning_content === 'string')
      this.thoughts = (this.thoughts ?? '') + delta.reasoning_content
    for (const part of delta?.tool_calls ?? []) this.takeCall(part)
  }

  private takeCall(part: NonNullable<Delta['tool_calls']>[number]) {
    const place = part.index ?? this.placeOf(part)
    this.calls[place] ??= { id: '', name: '', json: '' }
    const call = this.calls[place]
    if (part.id) call.id = part.id
    if (part.function?.name) call.name = part.function.name
    if (part.extra_content) call.extra = part.extra_content
    call.json += part.function?.arguments ?? ''
  }

  /** Gemini leaves out the number of a call. There, a new id or name begins a new one. */
  private placeOf(part: NonNullable<Delta['tool_calls']>[number]): number {
    const known = part.id ? this.calls.findIndex((call) => call?.id === part.id) : -1
    if (known >= 0) return known
    return part.id || part.function?.name ? this.calls.length : Math.max(this.calls.length - 1, 0)
  }
}

/** Models that think send a list at Mistral, with their thoughts beside the text. */
const wordsOf = (content: Delta['content']): string =>
  typeof content === 'string'
    ? content
    : (content ?? []).map(({ type, text }) => (type === 'text' ? (text ?? '') : '')).join('')

const toMessages = (target: Model, { messages }: Question): object[] =>
  messages
    // Several services refuse an answer that holds nothing.
    .filter((message) => message.role !== 'assistant' || message.text || message.calls?.length)
    .flatMap((message, index, all) => [
      // At Cloudflare, Mistral refuses a person right after the result of a tool.
      ...(target.model.startsWith('@cf/mistralai/') &&
      message.role === 'user' &&
      all[index - 1]?.role === 'tool'
        ? [{ role: 'assistant', content: '' }]
        : []),
      toMessage(message, target),
    ])

function toMessage(message: Question['messages'][number], { provider, model }: Model): object {
  if (message.role === 'user') return { role: 'user', content: message.text }
  if (message.role === 'tool')
    return { role: 'tool', tool_call_id: message.callId, content: message.text }
  const { text, calls, raw } = message
  return {
    role: 'assistant',
    // Some models at Cloudflare refuse a message without content, also next to a call.
    content: text || (provider.id === 'cloudflare' ? '' : null),
    // DeepSeek and Kimi refuse to go on without their own thoughts.
    ...(raw?.model === model && typeof raw.content === 'string'
      ? { reasoning_content: raw.content }
      : {}),
    ...(calls?.length
      ? {
          tool_calls: calls.map(({ id, name, input, extra }) => ({
            id,
            type: 'function',
            // A call that broke off has no input, but services refuse one without.
            function: { name, arguments: JSON.stringify(input ?? {}) },
            // Nobody but Gemini knows this field.
            ...(provider.id === 'gemini' && extra ? { extra_content: extra } : {}),
          })),
        }
      : {}),
  }
}

/** Reads the lines of an answer that arrives in parts. */
export async function* linesOf(
  body: ReadableStream<Uint8Array>,
  onSign?: () => void,
): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw brokenOff()
    })
    onSign?.()
    rest += done ? '\n' : decoder.decode(value, { stream: true })
    const lines = rest.split(/\r?\n/)
    rest = lines.pop() ?? ''
    yield* lines
    if (done) return
  }
}

export async function detailOf(response: Response): Promise<string> {
  const answer = parseJson(await response.text().catch(() => ''))
  // Gemini puts its error into a list.
  const parsed = (Array.isArray(answer) ? answer[0] : answer) as
    | {
        error?: { message?: string } | string
        errors?: { message?: string }[]
        message?: unknown
        detail?: unknown
      }
    | undefined
  const error = parsed?.error
  return (
    (typeof error === 'string' ? error : error?.message) ??
    parsed?.errors?.[0]?.message ??
    // Mistral has its message at the top.
    [parsed?.message, parsed?.detail].find((entry) => typeof entry === 'string') ??
    ''
  )
}
