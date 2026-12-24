import { z } from 'zod'
import type { Head } from './imap.ts'

const texts = (about: string) =>
  z
    .array(z.string().trim().min(2, 'Use at least two letters.').max(200))
    .max(50)
    .default([])
    .describe(about)

/** Which emails of a mailbox become the articles of one feed. An email has to fit all of it. */
export const choiceSchema = z.object({
  mailbox: z.string(),
  folder: z.string().min(1).max(500).default('INBOX'),
  from: texts('Addresses, names or domains of senders. One of them is enough. Empty for everyone.'),
  subject: texts('Words or phrases of the subject. One of them is enough. Empty for any subject.'),
})
export type Choice = z.infer<typeof choiceSchema>

/** What is saved with a feed. Nothing when it is damaged. */
export function readChoice(text: string | null): Choice | undefined {
  try {
    return choiceSchema.safeParse(JSON.parse(text ?? 'null')).data
  } catch {
    return undefined
  }
}

const same = (text: string) => text.normalize('NFKC').toLowerCase()

/**
 * An address has to be the whole address: "news@shop.example" does not let "fake-news@shop.example" in. A domain also
 * stands for the names below it. Everything else is looked for in the name of the sender.
 */
function isFrom({ name, address }: Head['from'], wanted: string): boolean {
  const text = same(wanted)
  if (/^[^@\s]+@[^@\s]+$/.test(text)) return same(address) === text
  const domain = /^@?((?:[^@\s.]+\.)+[^@\s.]{2,})$/.exec(text)?.[1]
  if (domain && [`@${domain}`, `.${domain}`].some((end) => same(address).endsWith(end))) return true
  return same(name).includes(text)
}

export const fits = (
  { from, subject }: Pick<Choice, 'from' | 'subject'>,
  head: Pick<Head, 'from' | 'subject'>,
): boolean =>
  (from.length === 0 || from.some((wanted) => isFrom(head.from, wanted))) &&
  (subject.length === 0 || subject.some((words) => same(head.subject).includes(same(words))))
