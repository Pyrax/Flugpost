import type { z } from 'zod'
import type { Db } from './db.ts'
import type { Http } from './http.ts'

export interface Context {
  db: Db
  http: Http
  userId: string
  now(): number
  /** Tells open windows which data changed, so they can load it again. */
  changed(...topics: Topic[]): void
}

export type Topic = 'articles' | 'feeds' | 'settings' | 'rules' | 'notices'

/**
 * Everything Flugpost can do is a command. The interfaces, the HTTP API, MCP and the AI chat all use the same list,
 * so a new command is available everywhere at once.
 */
export interface Command<Input extends z.ZodType = z.ZodType, Output = unknown> {
  summary: string
  /** read: changes nothing. write: can be undone. danger: needs a person's yes when an AI asks for it. */
  effect: 'read' | 'write' | 'danger'
  input: Input
  run(context: Context, input: z.output<Input>): Promise<Output>
}

export const command = <Input extends z.ZodType, Output>(definition: Command<Input, Output>) => definition

/** An error whose message is written for the person using the app. */
export class UserError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'UserError'
    this.status = status
  }
}
