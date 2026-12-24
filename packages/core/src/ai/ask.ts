import { type System, UserError } from '../context.ts'
import { askClaude } from './anthropic.ts'
import { type AiRole, type Model, modelFor } from './connections.ts'
import { askOpenAi } from './openai.ts'
import { askProgram } from './program.ts'
import { nameOf, needBudget, type Usage, usageStatement } from './usage.ts'

export interface ToolCall {
  id: string
  name: string
  input: unknown
}

export type Message =
  | { role: 'user'; text: string }
  /** `raw` is the answer exactly as the service sent it. Claude needs it back to continue after a tool call. */
  | {
      role: 'assistant'
      text: string
      calls?: ToolCall[]
      raw?: { model: string; content: unknown }
    }
  | { role: 'tool'; callId: string; name: string; text: string; failed?: boolean }

export interface Tool {
  name: string
  description: string
  schema: Record<string, unknown>
}

export interface Question {
  system: string
  messages: Message[]
  tools?: Tool[]
  maxTokens: number
  onText?(chunk: string): void
}

export interface Answer {
  text: string
  calls: ToolCall[]
  usage: Usage
  raw?: { model: string; content: unknown }
}

const patience = 5 * 60_000

/** Asks one model. The three kinds of services share this one shape, so the rest of the app never tells them apart. */
export function ask(system: System, target: Model, question: Question): Promise<Answer> {
  const askOne = { program: askProgram, anthropic: askClaude, openai: askOpenAi }
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new UserError('The AI did not answer within five minutes.')),
      patience,
    )
  })
  return Promise.race([askOne[target.provider.kind](system, target, question), tooLong]).finally(
    () => clearTimeout(timer),
  )
}

/** Asks the model a person chose for a job, within their monthly limit, and records what it used. */
export async function askFor(
  system: System,
  userId: string,
  role: AiRole,
  purpose: string,
  question: Question,
): Promise<Answer & { model: string; shared: boolean }> {
  const target = await modelFor(system, userId, role)
  if (!target) throw new UserError('Connect an AI in the settings first.')
  await needBudget(system, userId, target)
  const answer = await ask(system, target, question)
  const { sql, params } = usageStatement(userId, target, purpose, answer.usage, system.now())
  await system.db.run(sql, params)
  return { ...answer, model: nameOf(target), shared: Boolean(target.shared) }
}

/** Services do not always report usage. About four characters make a token. */
export const estimate = (question: Question, text: string): Usage => ({
  input: Math.ceil(
    (question.system.length +
      question.messages.reduce((sum, message) => sum + message.text.length, 0)) /
      4,
  ),
  output: Math.ceil(text.length / 4),
})

export function problemOf(status: number, detail: string): UserError {
  if (status === 403 && /\bpaid\b/i.test(detail))
    return new UserError('This model needs a paid plan at the AI service. Choose another one.')
  if (status === 401 || status === 403)
    return new UserError('The AI service did not accept the key.')
  if (status === 402) return new UserError('There is no credit left at the AI service.')
  if (status === 404) return new UserError('The AI service does not know this model or address.')
  if (status === 429)
    return new UserError('The AI service is busy or its free limit is reached. Try again later.')
  if (status >= 500)
    return new UserError('The AI service has a problem right now. Try again later.')
  return new UserError(
    `The AI service refused the request${detail ? `: ${detail.slice(0, 200)}` : '.'}`,
  )
}

export const noUse = 'The AI sent no usable answer. Another model may do better.'

/** Reads JSON from an answer, also when the model wrapped it in a code block or added a sentence. */
export function readJson(text: string): unknown {
  const start = text.search(/[[{]/)
  if (start < 0) return undefined
  const close = text[start] === '[' ? ']' : '}'
  for (let end = text.lastIndexOf(close); end > start; end = text.lastIndexOf(close, end - 1)) {
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch {}
  }
  return undefined
}
