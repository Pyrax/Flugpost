import type { Context } from '../context.ts'
import type { Statement } from '../db.ts'
import { hashId } from '../id.ts'
import { readValue, saveValue } from '../settings.ts'
import { parseJson } from './answer.ts'

/** What is finished of a text. When its writer breaks off, the next try goes on from here. */
export interface Draft {
  /** Null when the article keeps its own. */
  title?: string | null
  /** One for each part of the article. Behind them, the lists that were made of the main points of all parts. */
  texts: string[]
  /** The finished paragraphs of the part that comes next. */
  begun?: string
}

/** For everyone on a server together. Whoever comes back to an article does so soon. */
const mostDrafts = 50
const drafts = new Map<string, Draft>()

/** Android may end the app in the middle of a long text. A new start still knows the parts of the last one. */
const lastDraft = 'device:draft'

/** Nobody comes back to a text after this time. */
export const staleDrafts = (now: number): Statement => ({
  sql: 'DELETE FROM settings WHERE key = ? AND updated_at < ?',
  params: [lastDraft, now - 7 * 86_400_000],
})

/** It may be a part of a private email, which must not outlive the email. */
export const forgetDraft = (userId: string): Statement => ({
  sql: 'DELETE FROM settings WHERE user_id = ? AND key = ?',
  params: [userId, lastDraft],
})

/** The draft of a text, which only `keep` changes for others. */
export async function draftFor(context: Context, ...about: string[]) {
  const { db, userId } = context
  const key = JSON.stringify([userId, ...about])
  const name = hashId(key)
  const last = await readValue<{ name: string; draft: Draft }>(db, userId, lastDraft)
  const known = drafts.get(key) ?? (last?.name === name ? last.draft : undefined)
  const draft: Draft = structuredClone(known) ?? { texts: [] }
  return {
    draft,
    keep() {
      drafts.delete(key)
      drafts.set(key, draft)
      const [oldest] = drafts.keys()
      if (drafts.size > mostDrafts && oldest) drafts.delete(oldest)
    },
    /** Each part is paid for, so it is worth more than the memory of the app. */
    store: () =>
      saveValue(context, lastDraft, { name, draft: { title: draft.title, texts: draft.texts } }),
    async drop() {
      drafts.delete(key)
      await db.run("DELETE FROM settings WHERE user_id = ? AND key = ? AND value ->> 'name' = ?", [
        userId,
        lastDraft,
        name,
      ])
    },
  }
}

export const paragraphs = (texts: (string | undefined)[]) => texts.filter(Boolean).join('\n\n')

/**
 * What was there with what follows it. Some models begin anew, although they are asked not to, and choose other words
 * this time. As many paragraphs as there are already are left out then.
 */
export function goOn(before: string, text: string): string {
  if (text.startsWith(before)) return text
  if (before.startsWith(text)) return before
  const [old, all] = [before.split('\n\n'), text.split('\n\n')]
  const [first = '', ...others] = old
  // In a forecast or a price list, all paragraphs are alike, so there it tells nothing.
  const isAnew =
    isAlike(first, all[0] ?? '') &&
    ![...others, ...all.slice(1)].some((other) => isAlike(first, other))
  return paragraphs([before, isAnew ? all.slice(old.length).join('\n\n') : text])
}

/** Whether two paragraphs most likely say the same in other words. */
function isAlike(one: string, other: string): boolean {
  // Chinese has no spaces between its words.
  const words = /\p{Script=Han}|[\p{L}\p{N}]+/gu
  const [a, b] = [one, other].map((text) => new Set(text.toLowerCase().match(words)))
  if (!a || !b) return false
  const shared = [...a].filter((word) => b.has(word)).length
  return shared >= Math.max(3, Math.max(a.size, b.size) * 0.5)
}

/** Whether an answer is meant to be JSON, readable or not. */
export const isJson = (answer: string) => /\{\s*"(title|text)"/.test(answer)

/** The paragraphs of an answer that nothing will change any more. */
export function finishedIn(answer: string): string {
  const text = isJson(answer) ? (fieldIn(answer, 'text')?.text ?? '') : answer
  return text.slice(0, Math.max(0, text.lastIndexOf('\n\n'))).trim()
}

/**
 * Reads an answer in JSON while it is written. What it cannot read yet, it leaves to the end. Without a chunk, it looks
 * once more at what is there.
 */
export function readAlong(onText: (text: string) => void, onTitle?: (title: string) => void) {
  let answer = ''
  let length = 0
  let shown = ''
  let isTitled = !onTitle
  return (chunk?: string) => {
    answer += chunk ?? ''
    // Looking for the end of a paragraph after every word would keep a phone busy.
    if (chunk && answer.length < length + 80) return
    length = answer.length
    if (!isTitled) {
      const title = fieldIn(answer, 'title')
      // The text stands below the title, so it waits.
      if (!title?.isWhole) return
      isTitled = true
      onTitle?.(title.text)
    }
    const text = isJson(answer) ? finishedIn(answer) : ''
    if (text.length <= shown.length) return
    shown = text
    onText(text)
  }
}

/**
 * A text in JSON that may still go on. Nothing when it breaks off within a sign. It is whole only when the next field or
 * the end follows, because models forget to mark a quotation mark within a text.
 */
export function fieldIn(
  answer: string,
  name: 'title' | 'text',
): { text: string; isWhole: boolean } | undefined {
  const pattern = new RegExp(
    `"${name}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*)("\\s*(?:,\\s*"(?:title|text)"\\s*:|\\}))?`,
    's',
  )
  const [, begun, end] = pattern.exec(answer) ?? []
  const text = begun && parseJson(`${begun}"`)
  return typeof text === 'string' ? { text, isWhole: Boolean(end) } : undefined
}
