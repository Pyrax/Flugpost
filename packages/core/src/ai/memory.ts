import type { Message } from './answer.ts'
import type { Pending } from './permission.ts'
import type { Room } from './reading.ts'
import type { Change, Undone } from './undoing.ts'

/** A message as the database has it. */
export type Stored = Message & {
  pending?: Pending[]
  isCut?: boolean
  /** What a command has changed, as long as it can be taken back. */
  changes?: Change[]
  undone?: Undone
}

/** Comes behind the result of a command that the person took back. */
const saidUndone: Record<Undone, string> = {
  all: 'The person has undone this since then. Everything is as it was before.',
  part: 'The person has undone this since then, except for what had changed again by that time.',
}

/** What stands in the place of a result that a long chat has no room for any more. */
const leftOut =
  'This is no longer here, because the chat got too long. Run the command again if you need it.'
/** Leaving out less than this would hardly make room. */
const leastResult = 1000

/**
 * Leaves out the longest results of a chat that a model has refused as too long. When the assistant looks there again,
 * it gets smaller parts.
 */
export function withoutLongest<T extends Stored>(messages: T[], { characters }: Room): T[] {
  // Some lists have as many as 24,000 characters for every model, and would come back as they were.
  const most = Math.max(25_000, characters * 1.2)
  return messages.map((message) =>
    message.role === 'tool' && message.text.length > most ? { ...message, text: leftOut } : message,
  )
}

/**
 * Long chats lose what was looked up first, because that can be looked up again. If this is not enough, they lose their
 * oldest rounds, always at a message of the person, so tool calls keep their results.
 */
export function trim(messages: Stored[], { chat, round }: Room, taken: number): Message[] {
  const most = chat - taken
  const clean = withoutOldResults(messages, most, round - taken).map(readable)
  // Also when a very long article takes all of the room, the assistant still knows what was said before.
  const question = clean.findLastIndex(({ role }) => role === 'user')
  const room = Math.max(most, lengthOf(clean.slice(question)) + most / 10)
  let size = 0
  let start = clean.length
  for (let index = clean.length - 1; index >= 0; index--) {
    const message = clean[index] as Message
    size += message.text.length
    if (size > room && start < clean.length) break
    if (message.role === 'user') start = index
  }
  return clean.slice(start)
}

/** Without what only the app needs. The assistant has to know what was taken back. */
function readable({ pending: _, isCut: __, changes: ___, undone, ...message }: Stored): Message {
  const said = undone ? { text: `${message.text}\n${saidUndone[undone]}` } : {}
  return { ...message, ...said } as Message
}

export const lengthOf = (messages: Message[]) =>
  messages.reduce((sum, { text }) => sum + text.length, 0)

function withoutOldResults(messages: Stored[], chat: number, round: number): Stored[] {
  const size = lengthOf(messages)
  // Several short ones leave at once, and not one with every answer. Services take less for a chat that still begins
  // like the last time.
  const step = chat / 10
  let left = Math.ceil(size / step) * step
  const question = messages.findLastIndex(({ role }) => role === 'user')
  // The assistant has not read the last ones yet.
  const unread = messages.findLastIndex(({ role }) => role !== 'tool')
  return messages.map((message, index) => {
    const isOld = message.role === 'tool' && index < unread && message.text.length >= leastResult
    if (!isOld || left <= (index < question ? chat : round)) return message
    left -= message.text.length
    return { ...message, text: leftOut }
  })
}
