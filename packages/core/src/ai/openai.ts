import { type System, UserError } from '../context.ts'
import { type Answer, estimate, problemOf, type Question, type ToolCall } from './ask.ts'
import type { Model } from './connections.ts'

interface Delta {
  content?: string | null
  tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[]
}

interface Chunk {
  choices?: { delta?: Delta; message?: Delta }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } | null
  error?: { message?: string }
}

export const headersOf = ({ connection }: Pick<Model, 'connection'>): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...(connection.key ? { Authorization: `Bearer ${connection.key}` } : {}),
})

export const urlOf = (
  { connection, provider }: Pick<Model, 'connection' | 'provider'>,
  path: string,
) => (connection.baseUrl || provider.baseUrl || '').replace(/\/+$/, '') + path

/** Cloudflare has its list of models and its decision models beside the OpenAI-compatible address. */
export const urlBeside = (target: Pick<Model, 'connection' | 'provider'>, path: string) =>
  urlOf(target, '').replace(/\/v1$/, '') + path

/** The chat completions format, which OpenRouter, Ollama, LM Studio, Gemini, Mistral and many others share. */
export async function askOpenAi(
  system: System,
  target: Model,
  question: Question,
): Promise<Answer> {
  const response = await system.host.fetch(urlOf(target, '/chat/completions'), {
    method: 'POST',
    headers: headersOf(target),
    body: JSON.stringify({
      model: target.model,
      // OpenAI itself renamed this field. Everyone else kept the old name.
      [target.provider.id === 'openai' ? 'max_completion_tokens' : 'max_tokens']:
        question.maxTokens,
      // Gemma thinks at Cloudflare unless told not to. That counts as part of the answer, so short ones stayed empty.
      ...(target.provider.id === 'cloudflare' && /\/gemma-4-/.test(target.model)
        ? { chat_template_kwargs: { enable_thinking: false } }
        : {}),
      messages: [{ role: 'system', content: question.system }, ...question.messages.map(toMessage)],
      ...(question.tools?.length
        ? {
            tools: question.tools.map(({ name, description, schema }) => ({
              type: 'function',
              function: { name, description, parameters: schema },
            })),
          }
        : {}),
      ...(question.onText ? { stream: true, stream_options: { include_usage: true } } : {}),
    }),
  })
  if (!response.ok) throw problemOf(response.status, await detailOf(response))

  let text = ''
  let usage: Chunk['usage']
  const calls: { id: string; name: string; json: string }[] = []
  const take = (chunk: Chunk) => {
    if (chunk.error)
      throw new UserError(
        `The AI service reported a problem: ${chunk.error.message?.slice(0, 200) ?? 'unknown'}`,
      )
    if (chunk.usage) usage = chunk.usage
    const delta = chunk.choices?.[0]?.delta ?? chunk.choices?.[0]?.message
    if (delta?.content) {
      text += delta.content
      question.onText?.(delta.content)
    }
    for (const [position, part] of (delta?.tool_calls ?? []).entries()) {
      const index = part.index ?? position
      calls[index] ??= { id: '', name: '', json: '' }
      const call = calls[index]
      if (part.id) call.id = part.id
      if (part.function?.name) call.name = part.function.name
      call.json += part.function?.arguments ?? ''
    }
  }
  if (response.headers.get('content-type')?.includes('event-stream') && response.body) {
    for await (const data of events(response.body)) if (data !== '[DONE]') take(JSON.parse(data))
  } else take((await response.json()) as Chunk)

  return {
    text,
    calls: calls.filter(Boolean).map(
      ({ id, name, json }, index): ToolCall => ({
        id: id || `call-${index}`,
        name,
        input: parse(json),
      }),
    ),
    usage: usage
      ? { input: usage.prompt_tokens ?? 0, output: usage.completion_tokens ?? 0, cost: usage.cost }
      : estimate(question, text),
  }
}

function toMessage(message: Question['messages'][number]) {
  if (message.role === 'user') return { role: 'user', content: message.text }
  if (message.role === 'tool')
    return { role: 'tool', tool_call_id: message.callId, content: message.text }
  return {
    role: 'assistant',
    content: message.text || null,
    ...(message.calls?.length
      ? {
          tool_calls: message.calls.map(({ id, name, input }) => ({
            id,
            type: 'function',
            function: { name, arguments: JSON.stringify(input) },
          })),
        }
      : {}),
  }
}

/** Reads the data lines of a server-sent event stream. */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read()
    rest += done ? '\n' : decoder.decode(value, { stream: true })
    const lines = rest.split(/\r?\n/)
    rest = lines.pop() ?? ''
    for (const line of lines) if (line.startsWith('data:')) yield line.slice(5).trim()
    if (done) return
  }
}

const parse = (json: string): unknown => {
  try {
    return JSON.parse(json || '{}')
  } catch {
    return undefined
  }
}

export async function detailOf(response: Response): Promise<string> {
  const body = await response.text().catch(() => '')
  const answer = parse(body)
  // Gemini puts its error into a list.
  const parsed = (Array.isArray(answer) ? answer[0] : answer) as
    | { error?: { message?: string } | string; errors?: { message?: string }[] }
    | undefined
  const error = parsed?.error
  return (typeof error === 'string' ? error : error?.message) ?? parsed?.errors?.[0]?.message ?? ''
}
