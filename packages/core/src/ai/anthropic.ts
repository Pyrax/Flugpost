import type Anthropic from '@anthropic-ai/sdk'
import { type System, UserError } from '../context.ts'
import { type Answer, problemOf, type Question } from './ask.ts'
import type { Model } from './connections.ts'

/** Loaded only when someone uses Claude through an API key, so nobody else pays for its size. */
export async function connect(
  system: System,
  { connection, provider }: Pick<Model, 'connection' | 'provider'>,
) {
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
  try {
    const stream = client.messages.stream({
      model: target.model,
      max_tokens: Math.max(question.maxTokens, 8000),
      system: question.system,
      cache_control: { type: 'ephemeral' },
      messages: toMessages(question.messages, target.model),
      // These are short writing jobs. Models before generation 5 do not all know the setting.
      ...(/-(5|5-\d)$/.test(target.model) ? { output_config: { effort: 'low' as const } } : {}),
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
    })
    if (question.onText) stream.on('text', (text) => question.onText?.(text))
    const message = await stream.finalMessage()
    if (message.stop_reason === 'refusal') throw new UserError('Claude declined to answer this.')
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
    if (error instanceof APIError && error.status) throw problemOf(error.status, error.message)
    throw new UserError('Claude could not be reached. Check your connection.')
  }
}

/** Results of one round of tool calls must share a single user message. */
function toMessages(messages: Question['messages'], model: string): Anthropic.MessageParam[] {
  const result: Anthropic.MessageParam[] = []
  for (const message of messages) {
    if (message.role === 'user') result.push({ role: 'user', content: message.text })
    else if (message.role === 'assistant') {
      const content: Anthropic.ContentBlockParam[] =
        message.raw?.model === model
          ? (message.raw.content as Anthropic.ContentBlockParam[])
          : [
              ...(message.text ? [{ type: 'text' as const, text: message.text }] : []),
              ...(message.calls ?? []).map(({ id, name, input }) => ({
                type: 'tool_use' as const,
                id,
                name,
                input: input ?? {},
              })),
            ]
      if (content.length > 0) result.push({ role: 'assistant', content })
    } else {
      const block: Anthropic.ToolResultBlockParam = {
        type: 'tool_result',
        tool_use_id: message.callId,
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
