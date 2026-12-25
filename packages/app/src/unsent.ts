import { store } from './store.ts'

/** A chat, or a new one, which is about an article or about nothing in particular. */
export interface Place {
  chatId?: string
  articleId?: string
}
interface Unsent extends Place {
  text: string
  /** When the last letter was typed. */
  at: number
}

/** What was typed for the assistant and not sent yet, for each chat on its own. The page keeps it on this device. */
export const unsent = store<Record<string, Unsent>>({})

const keyOf = ({ chatId, articleId = '' }: Place) => chatId ?? `about ${articleId}`

export const unsentIn = (place: Place, all = unsent.get()): string => all[keyOf(place)]?.text ?? ''

/** Without a text, nothing of it stays. */
export const keepUnsent = ({ chatId, articleId }: Place, text: string): void => {
  const key = keyOf({ chatId, articleId })
  if (text === unsentIn({ chatId, articleId })) return
  unsent.set(({ [key]: _, ...others }) =>
    text ? { ...others, [key]: { chatId, articleId, text, at: Date.now() } } : others,
  )
}

/** Brings in what was kept until the last start. What was typed since then is newer. */
export function addUnsent(kept: Unsent[]) {
  const before = Object.fromEntries(kept.map((one) => [keyOf(one), one]))
  unsent.set((now) => ({ ...before, ...now }))
  return before
}

/** A new chat gets its id while someone types on, and loses it when its first question fails. */
export function moveUnsent(from: Place, to: Place): void {
  const text = unsentIn(from)
  if (!text || keyOf(from) === keyOf(to)) return
  keepUnsent(from, '')
  keepUnsent(to, [unsentIn(to), text].filter(Boolean).join('\n\n'))
}

const day = 86_400_000

/**
 * The chat for which someone typed something last, when that was not long ago. Whoever asks about an article only gets
 * to one about it.
 */
export function lastUnsent({ articleId }: Place, now = Date.now()): Place | undefined {
  const [last] = Object.values(unsent.get())
    .filter((one) => now - one.at < day && (!articleId || one.articleId === articleId))
    .sort((one, other) => other.at - one.at)
  return last && { chatId: last.chatId, articleId: last.articleId }
}
