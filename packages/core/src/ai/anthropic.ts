import type Anthropic from '@anthropic-ai/sdk'
import { type System, UserError } from '../context.ts'
import { type Answer, declined, problemOf, type Question } from './answer.ts'
import type { Model, Service } from './connections.ts'

/** Loaded only when someone uses Claude through an API key, so nobody else pays for its size. */
export async function connect(system: System, { connection, provider }: Service) {
  const { default: Client } = await import('@anthropic-ai/sdk')
  return new Client({
    apiKey: connection.key ?? '',
    baseURL: connection.baseUrl || provider.baseUrl,
    fetch: system.host.fetch as typeof fetch,
    // The key belongs to the person at this device, so using it in a web view is fine.
    dangerouslyAllowBrowser: true,
    maxRetries: 1,
  })
}

export async function askClaude(
  system: System,
  target: Model,
  question: Question,
): Promise<Answer> {
  const client = await connect(system, target)
  // The models before these do not all know the settings below.
  const isNew = /^claude-[a-z]+-5(-\d+)?$/.test(target.model)
  try {
    const stream = client.messages.stream(
      {
        model: target.model,
        // Its thoughts count too, and only what is really written costs money.
        max_tokens: Math.max(question.maxTokens * 4, 8000),
        system: question.system,
        cache_control: { type: 'ephemeral' },
        messages: toMessages(question.messages, target.model),
        ...(isNew
          ? {
              // These are short writing jobs.
              output_config: { effort: 'low' as const },
              // The instructions change during a chat, for example with a note. The thoughts from before are left out
              // then. Otherwise the service refuses the whole chat from there on.
              thinking: {
                type: 'adaptive' as const,
                block_binding: { prefix_mismatch_behavior: 'drop_block' as const },
              },
            }
          : {}),
        ...(question.tools?.length
          ? {
              tools: question.tools.map(({ name, description, schema }) => ({
                name,
                description,
                input_schema: schema as Anthropic.Tool.InputSchema,
                eager_input_streaming: true,
              })),
            }
          : {}),
      },
      {
        signal: question.signal,
        ...(isNew ? { headers: { 'anthropic-beta': 'thinking-binding-controls-2026-08-01' } } : {}),
      },
    )
    stream.on('streamEvent', () => question.onSign?.())
    if (question.onText) stream.on('text', (text) => question.onText?.(text))
    const message = await stream.finalMessage()
    if (message.stop_reason === 'refusal') throw new UserError(declined)
    const { usage } = message
    return {
      text: message.content.map((block) => (block.type === 'text' ? block.text : '')).join(''),
      calls:
        message.stop_reason === 'tool_use'
          ? message.content.flatMap((block) =>
              block.type === 'tool_use'
                ? [{ id: block.id, name: block.name, input: block.input }]
                : [],
            )
          : [],
      isCut: message.stop_reason === 'max_tokens',
      usage: {
        input:
          usage.input_tokens +
          (usage.cache_creation_input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0),
        output: usage.output_tokens,
      },
      raw: { model: target.model, content: message.content },
    }
  } catch (error) {
    if (error instanceof UserError) throw error
    const { APIError } = await import('@anthropic-ai/sdk')
    // A problem in the middle of an answer has a type, but no status any more.
    if (error instanceof APIError && (error.status || error.type))
      throw problemOf(error.status ?? 500, error.apiMessage ?? '')
    throw new UserError('Claude could not be reached. Check your connection.', 503)
  }
}

/** Results of one round of tool calls must share a single user message. */
function toMessages(messages: Question['messages'], model: string): Anthropic.MessageParam[] {
  const result: Anthropic.MessageParam[] = []
  // Other services and programs use the same ids again in every round, which Claude refuses.
  let round = ''
  const idOf = (id: string) => (round ? round + id.replace(/[^\w-]/g, '_') : id)
  for (const message of messages) {
    if (message.role === 'user') result.push({ role: 'user', content: message.text })
    else if (message.role === 'assistant') {
      round = message.raw?.model === model ? '' : `r${result.length}-`
      const content: Anthropic.ContentBlockParam[] =
        message.raw?.model === model
          ? (message.raw.content as Anthropic.ContentBlockParam[])
          : [
              ...(message.text ? [{ type: 'text' as const, text: message.text }] : []),
              ...(message.calls ?? []).map(({ id, name, input }) => ({
                type: 'tool_use' as const,
                id: idOf(id),
                name,
                input: input ?? {},
              })),
            ]
      if (content.length > 0) result.push({ role: 'assistant', content })
    } else {
      const block: Anthropic.ToolResultBlockParam = {
        type: 'tool_result',
        tool_use_id: idOf(message.callId),
        content: message.text,
        is_error: message.failed,
      }
      const last = result.at(-1)
      if (last?.role === 'user' && Array.isArray(last.content)) last.content.push(block)
      else result.push({ role: 'user', content: [block] })
    }
  }
  return result
}
