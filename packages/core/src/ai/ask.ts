import { type System, UserError } from '../context.ts'
import { inShort } from './about.ts'
import { type Answer, estimate, inSettings, noAi, type Question } from './answer.ts'
import { askClaude } from './anthropic.ts'
import { type AiRole, type Model, modelFor } from './connections.ts'
import { askDevice, isSmall, problemOfDevice } from './device.ts'
import { askOllama } from './ollama.ts'
import { askOpenAi } from './openai.ts'
import { askProgram } from './program.ts'
import { nameOf, needBudget, type Usage, usageStatement } from './usage.ts'

const patience = 5 * 60_000
/** Two questions may wait in front of this one, and Ai.kt stops each after four minutes. */
const patienceWithPhone = 13 * 60_000

/** Asks one model. All kinds of services share this one shape, so the rest of the app never tells them apart. */
export function ask(system: System, target: Model, question: Question): Promise<Answer> {
  question.signal?.throwIfAborted()
  const askOne = {
    device: askDevice,
    program: askProgram,
    anthropic: askClaude,
    openai: askOpenAi,
    ollama: askOllama,
  }
  const ending = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let wait = () => {}
  const tooLong = new Promise<never>((_, reject) => {
    if (isSmall(target)) {
      // The phone has held the app still in the meantime.
      timer = setTimeout(() => reject(problemOfDevice('asleep')), patienceWithPhone)
      return
    }
    // Slow computers write longer than that, but they do not stay silent.
    wait = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        reject(new UserError('The AI did not answer within five minutes.', 504))
        // A model on the own computer would go on with an answer that nobody waits for.
        ending.abort()
      }, patience)
    }
    wait()
  })
  const stopped = new Promise<never>((_, reject) =>
    question.signal?.addEventListener('abort', () => {
      reject(new UserError('This was stopped.'))
      ending.abort()
    }),
  )
  const { onText } = question
  const asked: Question = {
    ...question,
    // Added here and not where the instructions are written, because people can read those beside a text.
    system: `${inShort}\n\n${question.system}`,
    onText: onText && ((chunk) => !ending.signal.aborted && onText(chunk)),
    onSign: () => ending.signal.aborted || wait(),
    signal: ending.signal,
  }
  const answer = askOne[target.provider.kind](system, target, asked)
  return Promise.race([answer, tooLong, stopped]).finally(() => clearTimeout(timer))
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
  if (!target) throw inSettings(noAi)
  await needBudget(system, userId, target)
  const count = (usage: Usage) =>
    system.db.batch([usageStatement(userId, target, purpose, usage, system.now())])
  let heard = ''
  const { onText } = question
  const listening = {
    ...question,
    onText:
      onText &&
      ((chunk: string) => {
        heard += chunk
        onText(chunk)
      }),
  }
  const answer = await ask(system, target, listening).catch(async (error) => {
    // What it wrote before it broke off costs the same.
    if (heard) await count(estimate(question, heard))
    throw error
  })
  await count(answer.usage)
  return { ...answer, model: nameOf(target), shared: Boolean(target.shared) }
}
