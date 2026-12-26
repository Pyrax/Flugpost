import { type EngineEvent, UserError } from './context.ts'
import type { Client, CommandName, Engine } from './engine.ts'
import type { Rescued } from './rescue.ts'

/**
 * An engine on a thread of its own. Reading feeds keeps a processor busy for seconds, and the app must answer every tap
 * in the meantime. What goes between the two is plain data, so each host can send it in its own way.
 */
export interface Question {
  id: number
  /** A command, or what the host asks for on a timer. */
  name: CommandName | Chore
  input?: unknown
}
/** "ready" waits for the start of the engine. "rescue" is for a database that is too damaged for one, see rescue.ts. */
type Chore = 'ready' | 'tick' | 'prune' | 'rescue'

export type Reply =
  | { id: number; result?: unknown }
  /** Only an error for people has a status. */
  | { id: number; problem: string; status?: number }
  | { event: EngineEvent }

/** The side of the app. */
export interface DistantEngine {
  client: Client
  /** Says whether the database was empty. */
  ready(): Promise<boolean>
  tick(isShort?: boolean): Promise<number>
  prune(): Promise<void>
  rescue(file: string): Promise<Rescued>
  /** Takes what the other side sends. */
  receive(reply: Reply): void
}

/** `last` is the number before the first question. Several sides that ask the same engine count from different ones. */
export function engineOver(send: (question: Question) => void, last = 0): DistantEngine {
  const waiting = new Map<number, PromiseWithResolvers<unknown>>()
  const listeners = new Set<(event: EngineEvent) => void>()
  const ask = <T>(name: Question['name'], input?: unknown): Promise<T> => {
    const id = ++last
    const answer = Promise.withResolvers<unknown>()
    waiting.set(id, answer)
    send({ id, name, input })
    return answer.promise as Promise<T>
  }
  return {
    client: {
      call: (name, input) => ask(name, input),
      subscribe(listener) {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    },
    ready: () => ask('ready'),
    tick: (isShort) => ask('tick', isShort),
    prune: () => ask('prune'),
    rescue: (file) => ask('rescue', file),
    receive(reply) {
      if ('event' in reply) {
        for (const listener of listeners) listener(reply.event)
        return
      }
      const answer = waiting.get(reply.id)
      waiting.delete(reply.id)
      if (!('problem' in reply)) answer?.resolve(reply.result)
      else if (reply.status) answer?.reject(new UserError(reply.problem, reply.status))
      else answer?.reject(new Error(reply.problem))
    },
  }
}

/** The side of the engine. Questions may come before it has started. */
export function answerFor(
  starting: Promise<Engine>,
  send: (reply: Reply) => void,
): (question: Question) => Promise<void> {
  const ready = starting.then((engine) => {
    const client = engine.client()
    client.subscribe((event) => send({ event }))
    return { engine, client }
  })
  // Whoever asks first hears about it.
  ready.catch(() => {})
  const answer = async ({ name, input }: Question): Promise<unknown> => {
    const { engine, client } = await ready
    if (name === 'ready') return engine.isNew
    if (name === 'tick') return engine.tick(input === true)
    if (name === 'prune') return engine.prune()
    return client.call(name as CommandName, input as never)
  }
  return async (question) => {
    const { id } = question
    try {
      send({ id, result: await answer(question) })
    } catch (error) {
      const problem = error instanceof Error ? error.message : String(error)
      send({ id, problem, status: error instanceof UserError ? error.status : undefined })
    }
  }
}
