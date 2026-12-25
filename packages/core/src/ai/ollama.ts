import type { System } from '../context.ts'
import {
  type Answer,
  answerIn,
  estimate,
  problemOf,
  type Question,
  reported,
  send,
} from './answer.ts'
import type { Model } from './connections.ts'
import { detailOf, headersOf, linesOf, toolsOf, urlBeside } from './openai.ts'

interface Part {
  message?: {
    content?: string
    tool_calls?: { id?: string; function: { name: string; arguments?: unknown } }[]
  }
  done_reason?: string
  prompt_eval_count?: number
  eval_count?: number
  error?: string
}

/**
 * Ollama's own format. On most computers it takes 4096 tokens for question and answer together and cuts off the
 * beginning of what is longer. Only here can a request ask for more.
 */
export async function askOllama(
  system: System,
  target: Model,
  question: Question,
): Promise<Answer> {
  const needed = estimate(question, '').input * 1.5 + question.maxTokens
  const response = await send(system, urlBeside(target, '/api/chat'), {
    method: 'POST',
    headers: headersOf(target),
    body: JSON.stringify({
      model: target.model,
      // Models think unless told not to. That counts as part of the answer, so short ones stayed empty.
      think: false,
      stream: Boolean(question.onText),
      options: {
        num_predict: question.maxTokens,
        // Few sizes, because each new one loads the model again.
        num_ctx: Math.max(16_384, 2 ** Math.ceil(Math.log2(needed))),
      },
      messages: [{ role: 'system', content: question.system }, ...question.messages.map(toMessage)],
      ...toolsOf(question),
    }),
    signal: question.signal,
  })
  if (!response.ok) throw problemOf(response.status, await detailOf(response))
  const answer: Answer = { text: '', calls: [], usage: estimate(question, '') }
  // A whole answer is one line, a stream has one for each part.
  if (response.body)
    for await (const line of linesOf(response.body, question.onSign))
      if (line.trim()) take(answer, answerIn(line), question.onText)
  return answer
}

function take(answer: Answer, part: Part, onText: Question['onText']) {
  if (part.error) throw reported('The AI service', part.error)
  if (part.message?.content) {
    answer.text += part.message.content
    onText?.(part.message.content)
  }
  for (const { id, function: call } of part.message?.tool_calls ?? [])
    answer.calls.push({
      id: id || `call-${answer.calls.length}`,
      name: call.name,
      input: call.arguments ?? {},
    })
  if (part.done_reason === 'length') answer.isCut = true
  if (part.eval_count)
    answer.usage = { input: part.prompt_eval_count ?? 0, output: part.eval_count }
}

const toMessage = (message: Question['messages'][number]) =>
  message.role === 'tool'
    ? {
        role: 'tool',
        tool_call_id: message.callId,
        tool_name: message.name,
        content: message.text,
      }
    : {
        role: message.role,
        content: message.text,
        ...(message.role === 'assistant' && message.calls?.length
          ? {
              tool_calls: message.calls.map(({ id, name, input }) => ({
                id,
                function: { name, arguments: input ?? {} },
              })),
            }
          : {}),
      }
