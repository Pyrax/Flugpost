import type { Feed } from '@flugpost/core'
import { t } from './language.ts'
import { store } from './store.ts'

export type MailChoice = NonNullable<Feed['mail']>

interface MailWindow {
  /** The feed whose emails are chosen anew. Without it, a new one is made. */
  feed?: Feed
  /** The mailbox to choose from. */
  mailbox?: string
  /** Asks for an address and a password, to connect a mailbox or to enter a new password for this one. */
  isConnecting?: boolean
  /** What someone typed already. */
  address?: string
}

/** The window to connect a mailbox and to choose emails, wherever someone asked for it. */
export const mailWindow = store<MailWindow | undefined>(undefined)

/** Whether someone looks for a way to follow emails, such as with “newsletter” or with their own address. */
export const isAboutMail = (text: string) => {
  const typed = text.trim().toLowerCase()
  return (
    isMailAddress(typed) ||
    (typed.length > 2 &&
      ['emails', 'e-mails', 'mailbox', 'newsletters', 'inbox', 'imap', 'gmail', 'outlook'].some(
        (word) => word.startsWith(typed),
      ))
  )
}
export const isMailAddress = (text: string) => /^[^@\s/:]+@[^@\s/:]+\.[^@\s/:]+$/.test(text.trim())

/** The choice of a feed in a few words. */
export function aboutChoice({ from, subject }: MailChoice): string {
  const senders = from.join(', ')
  const words = subject.map((text) => `“${text}”`).join(', ')
  if (from.length > 0 && subject.length > 0)
    return t('From {senders}, with {words} in the subject', { senders, words })
  if (from.length > 0) return t('From {senders}', { senders })
  if (subject.length > 0) return t('With {words} in the subject', { words })
  return t('Every email of the folder')
}
