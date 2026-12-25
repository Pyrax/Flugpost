import { type System, UserError } from '../context.ts'
import type { Usage } from './usage.ts'

export interface ToolCall {
  id: string
  name: string
  input: unknown
  /** Gemini signs its calls and refuses the next request without the signature. */
  extra?: unknown
}

export type Message =
  | { role: 'user'; text: string }
  /** `raw` is what a service needs back to go on: the whole answer for Claude, the thoughts for DeepSeek and Kimi. */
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
  /** The first word is all that counts, so the rest may be cut off. */
  isBrief?: boolean
  onText?(chunk: string): void
  /** The service is still at work, also when it only thinks. */
  onSign?(): void
  /** Nobody waits for the answer any more. */
  signal?: AbortSignal
}

export interface Answer {
  text: string
  calls: ToolCall[]
  usage: Usage
  /** It was not finished when it reached the longest length. */
  isCut?: boolean
  raw?: { model: string; content: unknown }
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

/** The apps know by the 402 that the settings of AI help, and offer them. */
export const inSettings = (text: string) => new UserError(text, 402)

const noCredit = 'There is no credit left at the AI service.'
const needsPlan = 'This model needs a paid plan at the AI service. Choose another one.'
const spent = 'A spending limit at the AI service is reached. You can raise it there.'
const tooMany = 'The AI service is busy or its free limit is reached. Try again later.'
const tooLarge = 'This request is too large for the limits of your plan at the AI service.'

/** The same number has several meanings, so the words of the service decide. The first line that fits counts. */
const meanings: [status: number[], words: RegExp, text: string][] = [
  [
    [401, 403],
    /\bmissing scopes\b/i,
    'This key lacks a permission. Make one with all permissions at the AI service.',
  ],
  [[403], /\bpaid\b/i, needsPlan],
  // Gemini gives a model that is not part of the free tier a limit of 0.
  [[429], /limit:\s*0(?!\d|\.\d)/i, needsPlan],
  // OpenAI, Kimi and xAI do not use 402 for this.
  [[403], /\bcredits?\b/i, noCredit],
  [
    [429],
    /\bno credits\b|\bcredit balance\b|insufficient balance|balance is insufficient/i,
    noCredit,
  ],
  [[403], /\blimit\b/i, spent],
  [[429], /\bspend(ing)? cap\b/i, spent],
  [
    [404],
    /data policy/i,
    'Your privacy settings at the AI service do not allow this model. Change them there or choose another model.',
  ],
  [
    [400],
    /^function tools\b/i,
    'This model cannot be the assistant here. Choose another one for it.',
  ],
  [
    [401, 403],
    /^/,
    'The AI service did not accept the key. Enter it again in the settings, under AI.',
  ],
  [[402], /^/, noCredit],
  [[404], /^/, 'The AI service does not know this model or address.'],
  // OpenAI says so when a single question has more tokens than an account may use in a minute. Waiting does not help.
  [[429], /^request too large\b/i, tooLarge],
  [[429], /^/, tooMany],
]

/** The connection is the problem and not the question, so the same one may work a moment later. */
const ofConnection = (text: string) => new UserError(text, 503)
const half = 'The AI service broke off its answer. Try again.'
export const brokenOff = () => ofConnection(half)
/** Whether a question did not even get there. Half an answer costs as much as a whole one. */
export const isUnreached = (error: unknown) =>
  error instanceof UserError && error.status === 503 && error.message !== half

/** Nobody waits for this text right now. */
export const stopped = () => new UserError('Flugpost stopped writing this text.', 409)

/** Sends a question to a service, and tells in words when it does not get there. */
export async function send({ host }: System, url: string, init: RequestInit): Promise<Response> {
  try {
    return await host.fetch(url, init)
  } catch (error) {
    if (error instanceof UserError) throw error
    throw ofConnection('The AI service could not be reached.')
  }
}

export const strange = (name = 'The AI service') =>
  new UserError(`${name} answered, but not like an AI. Check the address.`)

/** What a service sent. Behind a wrong address, or before someone has signed in to a network, it is a web page. */
export function answerIn(text: string, name?: string): object {
  const answer = parseJson(text)
  if (typeof answer !== 'object' || answer === null) throw strange(name)
  return answer
}

export async function readAnswer(response: Response, name?: string): Promise<object> {
  const text = await response.text().catch(() => {
    throw brokenOff()
  })
  return answerIn(text, name)
}

/** Tells in words what a refusal means. */
export function problemOf(status: number, detail: string): UserError {
  const known = meanings.find(([codes, words]) => codes.includes(status) && words.test(detail))
  // Another key or model helps against all of them but one.
  if (known) return known[2] === tooMany ? new UserError(tooMany) : inSettings(known[2])
  if (status >= 500)
    return new UserError('The AI service has a problem right now. Try again later.')
  return new UserError(
    `The AI service refused the request${detail ? `: ${detail.slice(0, 200)}` : '.'}`,
  )
}

/** For a problem that a service or program tells about in its answer. */
export const reported = (name: string, problem?: string | null) =>
  new UserError(`${name} reported a problem: ${(problem ?? 'unknown').slice(0, 200)}`)

export const noAi = 'Connect an AI in the settings first.'
export const noUse = 'The AI sent no usable answer. Another model may do better.'
export const declined = 'Claude declined to answer this.'

function parse(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return undefined
  }
}

/** Nothing when the text is no JSON. */
export const parseJson = (text: string): unknown => parse(text) ?? parse(withoutBreaks(text))

/** Many models begin a new line inside of a text, which JSON does not allow. The last text may have no end. */
const withoutBreaks = (json: string) =>
  json.replace(/"(?:[^"\\]|\\.?)*("|$)/gs, (text) =>
    text.replace(/[\n\r\t]/g, (sign) => JSON.stringify(sign).slice(1, -1)),
  )

/** Reads JSON from an answer, also when the model wrapped it in a code block or added a sentence. */
export function readJson(text: string): unknown {
  const start = text.search(/[[{]/)
  if (start < 0) return undefined
  const json = text.slice(start)
  // Once for the whole answer, because a long one about code has thousands of brackets to try.
  return beginningOf(json) ?? beginningOf(withoutBreaks(json))
}

/** The JSON that a text begins with. */
function beginningOf(text: string): unknown {
  const close = text[0] === '[' ? ']' : '}'
  for (let end = text.lastIndexOf(close); end > 0; end = text.lastIndexOf(close, end - 1)) {
    const found = parse(text.slice(0, end + 1))
    if (found !== undefined) return found
  }
  return undefined
}
