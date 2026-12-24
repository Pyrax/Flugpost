import { type System, UserError } from '../context.ts'
import { inShort } from './about.ts'
import { type Answer, noAi, type Question } from './answer.ts'
import { askClaude } from './anthropic.ts'
import { type AiRole, type Model, modelFor } from './connections.ts'
import { askDevice, isSmall, problemOfDevice } from './device.ts'
import { askOllama } from './ollama.ts'
import { askOpenAi } from './openai.ts'
import { askProgram } from './program.ts'
import { nameOf, needBudget, usageStatement } from './usage.ts'

const patience = 5 * 60_000
/** Two questions may wait in front of this one, and Ai.kt stops each after four minutes. */
const patienceWithPhone = 13 * 60_000

/** Asks one model. All kinds of services share this one shape, so the rest of the app never tells them apart. */
export function ask(system: System, target: Model, question: Question): Promise<Answer> {
  const askOne = {
    device: askDevice,
    program: askProgram,
    anthropic: askClaude,
    openai: askOpenAi,
    ollama: askOllama,
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLong = new Promise<never>((_, reject) => {
    timer = isSmall(target)
      ? // The phone has held the app still in the meantime.
        setTimeout(() => reject(problemOfDevice('asleep')), patienceWithPhone)
      : setTimeout(
          () => reject(new UserError('The AI did not answer within five minutes.')),
          patience,
        )
  })
  // Added here and not where the instructions are written, because people can read those beside a text.
  const asked = { ...question, system: `${inShort}\n\n${question.system}` }
  return Promise.race([askOne[target.provider.kind](system, target, asked), tooLong]).finally(() =>
    clearTimeout(timer),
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
  if (!target) throw new UserError(noAi)
  await needBudget(system, userId, target)
  const answer = await ask(system, target, question)
  await system.db.batch([usageStatement(userId, target, purpose, answer.usage, system.now())])
  return { ...answer, model: nameOf(target), shared: Boolean(target.shared) }
}
