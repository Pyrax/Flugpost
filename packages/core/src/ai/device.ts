import { type System, UserError } from '../context.ts'
import type { Answer, Question } from './answer.ts'
import type { Model } from './connections.ts'
import { providerOf } from './providers.ts'

/**
 * The AI that a phone brings along: Gemini Nano on Android, Apple Intelligence on an iPhone. It costs nothing and
 * no text leaves the phone. In return it is small, and it answers only while the app is on the screen.
 */
export interface DeviceAi {
  /** Which of the providers it is. */
  provider: 'gemini-nano' | 'apple-intelligence'
  look(): Promise<DeviceState>
  /** Lets the phone load its model. Resolves when that has begun, and `look` tells the rest. */
  load(): Promise<void>
  /** Keeps the screen on while someone waits for a long text, because the AI stops when it goes dark. */
  stayAwake(on: boolean): Promise<void>
  ask(question: { system: string; text: string; maxTokens: number }): Promise<DeviceAnswer>
}

export interface DeviceState {
  /**
   * missing: the phone has to load its model first. off: the person can switch it on in the settings of the phone.
   * later: the phone prepares it by itself, or does not have it. old: only a newer version of the system has it.
   * tired: it needs a long break. never: not on this phone.
   */
  state: 'ready' | 'missing' | 'loading' | 'off' | 'later' | 'old' | 'tired' | 'never'
  /** The app is on the screen. */
  isAwake: boolean
  /** While it loads, in bytes. */
  loaded?: number
  total?: number
  /** The last time, the model could not be loaded. */
  hasFailed?: boolean
}

export type DeviceAnswer =
  /** isCut: it was not finished when it reached the longest length. */
  | { text: string; isCut?: boolean }
  /**
   * asleep: the app is no longer on the screen. busy: too much was asked. refused: the phone does not want to answer
   * this. long: the text is too long. gone: the model is not there, or no longer.
   */
  | { problem: 'asleep' | 'busy' | 'refused' | 'long' | 'gone' | 'failed'; detail?: string }

type Problem = Extract<DeviceAnswer, { problem: string }>['problem']

const meanings: Record<Problem, string> = {
  asleep: 'The AI of this phone only answers while Flugpost is open.',
  refused: 'The AI of this phone does not want to answer this.',
  busy: 'The AI of this phone needs a break. Try again later.',
  long: 'This text is too long for the AI of this phone.',
  gone: 'The AI of this phone is not ready. The settings say why.',
  failed: 'The AI of this phone could not answer.',
}

/** Once the app is on the screen again, the same question works. When the model is gone, the settings say why. */
export const problemOfDevice = (problem: Problem) =>
  new UserError(meanings[problem], { asleep: 503, gone: 402 }[problem as 'gone'] ?? 400)

const means = (error: unknown, ...problems: Problem[]) =>
  error instanceof UserError && problems.some((problem) => meanings[problem] === error.message)

/** Whoever finds the phone asleep waits for the next time the app is open. That is no trouble. */
export const isAsleep = (error: unknown) => means(error, 'asleep')
/** The phone cannot answer anything right now. Another AI can. */
export const isFromPhone = (error: unknown) => means(error, 'gone', 'busy', 'failed', 'asleep')
/** This one text is the problem. The next one may work. */
export const isAboutText = (error: unknown) => means(error, 'refused', 'long')

/** The connection to the AI of the phone itself. */
export const isOfPhone = ({ provider }: { provider: string }) =>
  providerOf(provider)?.kind === 'device'

/** Small models get one article at a time, and no lists. */
export const isSmall = (target: Model | undefined) => target?.provider.kind === 'device'

/** Whether this is the model of this phone, and only later it can answer again. Fails when that needs the person. */
export async function isResting({ host }: System, target: Model | undefined): Promise<boolean> {
  if (!isSmall(target)) return false
  const now = await host.deviceAi?.look()
  if (!now?.isAwake) return true
  if (['missing', 'off', 'later', 'old', 'never'].includes(now.state)) throw problemOfDevice('gone')
  return now.state !== 'ready'
}

export async function askDevice(
  { host }: System,
  _: Model,
  { system, messages, maxTokens, onText, isBrief }: Question,
): Promise<Answer> {
  const text = messages.map((message) => message.text).join('\n\n')
  // In the background there is none, see isResting.
  const answer = (await host.deviceAi?.ask({ system, text, maxTokens })) ?? { problem: 'asleep' }
  if ('problem' in answer) {
    if (answer.detail) console.error(`Flugpost: the AI of the phone failed. ${answer.detail}`)
    throw problemOfDevice(answer.problem)
  }
  if (answer.isCut && !isBrief) throw problemOfDevice('long')
  onText?.(answer.text)
  // It costs nothing, so it does not count towards the limit of the month.
  return { text: answer.text, calls: [], usage: { input: 0, output: 0 } }
}
