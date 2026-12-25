import { withoutEndless } from '../content/endless.ts'
import { type System, UserError } from '../context.ts'
import { readTrouble, saveValue, troubleKey } from '../settings.ts'
import { inShort } from './about.ts'
import { type Answer, estimate, inSettings, noAi, type Question, stopped } from './answer.ts'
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
  const askOne = {
    device: askDevice,
    program: askProgram,
    anthropic: askClaude,
    openai: askOpenAi,
    ollama: askOllama,
  }
  if (question.signal?.aborted) return Promise.reject(stopped())
  const ending = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let wait = () => {}
  const over = new Promise<never>((_, reject) => {
    // A model on the own computer would go on with an answer that nobody waits for, and others cost more.
    const end = (reason: UserError) => {
      reject(reason)
      ending.abort()
    }
    question.signal?.addEventListener('abort', () => end(stopped()))
    if (isSmall(target)) {
      // The phone has held the app still in the meantime.
      timer = setTimeout(() => reject(problemOfDevice('asleep')), patienceWithPhone)
      return
    }
    // Slow computers write longer than that, but they do not stay silent.
    wait = () => {
      clearTimeout(timer)
      timer = setTimeout(
        () => end(new UserError('The AI did not answer within five minutes.', 504)),
        patience,
      )
    }
    wait()
  })
  const { onText } = question
  const asked: Question = {
    ...question,
    // Added here and not where the instructions are written, because people can read those beside a text.
    system: `${inShort}\n\n${question.system}`,
    onText: onText && ((chunk) => !ending.signal.aborted && onText(chunk)),
    onSign: () => ending.signal.aborted || wait(),
    signal: ending.signal,
  }
  return Promise.race([askOne[target.provider.kind](system, target, asked), over]).finally(() =>
    clearTimeout(timer),
  )
}

/** The settings say why the AI could not do its work in the background, until it answers again. */
export async function endTrouble(system: System, userId: string, role: AiRole): Promise<void> {
  const step = role === 'chat' ? 'summaries' : 'ai'
  if (!(await readTrouble(system.db, userId, step))) return
  await saveValue({ ...system, userId }, troubleKey(step), null)
  system.emit({ type: 'changed', topics: ['ai'], userId })
}

/** Asks the model a person chose for a job, within their monthly limit, and records what it used. */
export async function askFor(
  system: System,
  userId: string,
  role: AiRole,
  purpose: string,
  question: Question,
): Promise<Answer & { model: string; shared: boolean; isShortened: boolean }> {
  const target = await modelFor(system, userId, role)
  if (!target) throw inSettings(noAi)
  if (question.signal?.aborted) throw stopped()
  await needBudget(system, userId, target)
  const count = (usage: Usage) =>
    system.db.batch([usageStatement(userId, target, purpose, usage, system.now())])
  let heard = ''
  let told = 0
  const { onText } = question
  const listening = {
    ...question,
    onText:
      onText &&
      ((chunk: string) => {
        heard += chunk
        const text = withoutEndless(heard)
        if (text.length > told) onText(text.slice(told))
        told = text.length
      }),
  }
  const answer = await ask(system, target, listening).catch(async (error) => {
    // What it wrote before it broke off costs the same, and so does the question.
    if (heard || question.signal?.aborted) await count(estimate(question, heard))
    throw error
  })
  await count(answer.usage)
  await endTrouble(system, userId, role)
  const text = withoutEndless(answer.text)
  return {
    ...answer,
    text,
    isShortened: text !== answer.text,
    model: nameOf(target),
    shared: Boolean(target.shared),
  }
}
