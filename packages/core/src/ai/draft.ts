import { parseJson } from './answer.ts'

/** What is finished of a text. When its writer breaks off, the next try goes on from here. */
export interface Draft {
  /** Null when the article keeps its own. */
  title?: string | null
  /** One for each part of the article. */
  texts: string[]
  /** The finished paragraphs of the part that comes next. */
  begun?: string
}

/** For everyone on a server together. Whoever comes back to an article does so soon. */
const mostDrafts = 50
const drafts = new Map<string, Draft>()

/** The draft of a text, which only `keep` changes for others. */
export function draftFor(...about: string[]) {
  const key = JSON.stringify(about)
  const draft: Draft = structuredClone(drafts.get(key)) ?? { texts: [] }
  return {
    draft,
    keep() {
      drafts.delete(key)
      drafts.set(key, draft)
      const [oldest] = drafts.keys()
      if (drafts.size > mostDrafts && oldest) drafts.delete(oldest)
    },
    drop: () => drafts.delete(key),
  }
}

export const paragraphs = (texts: (string | undefined)[]) => texts.filter(Boolean).join('\n\n')

/** What was there with what follows it. Some models begin anew, although they are asked not to. */
export function goOn(before: string, text: string): string {
  if (text.startsWith(before)) return text
  return before.startsWith(text) ? before : paragraphs([before, text])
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
