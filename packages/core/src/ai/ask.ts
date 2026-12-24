import { type System, UserError } from '../context.ts'
import { inShort } from './about.ts'
import type { Answer, Question } from './answer.ts'
import { askClaude } from './anthropic.ts'
import { type AiRole, type Model, modelFor } from './connections.ts'
import { askOllama } from './ollama.ts'
import { askOpenAi } from './openai.ts'
import { askProgram } from './program.ts'
import { nameOf, needBudget, usageStatement } from './usage.ts'

const patience = 5 * 60_000

/** Asks one model. All kinds of services share this one shape, so the rest of the app never tells them apart. */
export function ask(system: System, target: Model, question: Question): Promise<Answer> {
  const askOne = { program: askProgram, anthropic: askClaude, openai: askOpenAi, ollama: askOllama }
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(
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
  if (!target) throw new UserError('Connect an AI in the settings first.')
  await needBudget(system, userId, target)
  const answer = await ask(system, target, question)
  const { sql, params } = usageStatement(userId, target, purpose, answer.usage, system.now())
  await system.db.run(sql, params)
  return { ...answer, model: nameOf(target), shared: Boolean(target.shared) }
}
