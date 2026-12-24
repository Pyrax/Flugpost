import type { Feed, Output } from '@flugpost/core'
import { providerOf } from '@flugpost/core/mail/servers'
import { useEffect, useState } from 'react'
import { messageOf, queries, useClient, useData } from './data.ts'
import { play } from './feedback.ts'
import { t } from './language.ts'
import { store } from './store.ts'

export type MailChoice = NonNullable<Feed['mail']>
export type Mailbox = Output<'mail.list'>['mailboxes'][number]
export type Sender = Output<'mail.look'>['senders'][number]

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
export const isMailAddress = (text: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text.trim())

/** What to know about the provider of an address before its password is of any use. */
export function passwordHint(address: string):
  | {
      text: string
      /** Where the password is made. */
      link?: string
      isClosed?: boolean
      isForApps?: boolean
    }
  | undefined {
  const provider = providerOf(address)
  if (!provider) return undefined
  const { name, needs, help, isClosed } = provider
  if (isClosed)
    return {
      isClosed,
      text: t(
        '{name} does not let other programs read a mailbox with a password, so Flugpost cannot connect it yet.',
        { name },
      ),
    }
  if (needs === 'app')
    return {
      isForApps: true,
      link: help,
      text: t(
        '{name} wants a password that is made for one app only. Create one for Flugpost and enter it here, not your usual password.',
        { name },
      ),
    }
  return needs
    ? {
        text: t(
          'At {name}, other programs are switched off at first. Allow POP3 and IMAP in the settings of your mailbox there.',
          { name },
        ),
      }
    : undefined
}

/** Connects a mailbox, or takes a new password for one. */
export function useMailboxForm(known: Partial<Mailbox> = {}, onDone: (id: string) => void) {
  const client = useClient()
  const [address, setAddress] = useState(known.address ?? '')
  const [password, setPassword] = useState('')
  const [server, setServer] = useState(known.server ?? '')
  const [user, setUser] = useState(known.user ?? '')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const hint = passwordHint(address)
  /** No password helps, except at another server that stands in for the provider. */
  const isClosed = Boolean(hint?.isClosed) && !server.trim()
  return {
    ...{ address, setAddress, password, setPassword, server, setServer, user, setUser },
    ...{ busy, problem, hint, isClosed },
    /** Nobody knows the provider and something went wrong, so the server may be the reason. */
    needsServer: Boolean(problem) && !providerOf(address),
    isComplete: /^[^@\s]+@[^@\s]+$/.test(address.trim()) && Boolean(password) && !isClosed,
    async connect() {
      setBusy(true)
      setProblem('')
      try {
        const { id } = await client.call('mail.connect', {
          id: known.id,
          address,
          password,
          server: server.trim() || undefined,
          user: user.trim() || undefined,
        })
        // The next step needs to know it.
        await queries.refetchQueries({ queryKey: ['mail.list'] })
        play('save')
        onDone(id)
      } catch (error) {
        play('error')
        setProblem(messageOf(error))
      }
      setBusy(false)
    },
  }
}

/** The latest value, once nothing has changed for a moment. */
function useSettled<Value>(value: Value, wait: number): Value {
  const key = JSON.stringify(value)
  const [settled, setSettled] = useState({ key, value })
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the value
  useEffect(() => {
    const timer = setTimeout(() => setSettled({ key, value }), wait)
    return () => clearTimeout(timer)
  }, [key, wait])
  return settled.value
}

/** What is in a field counts already, also when nobody has pressed Enter yet. */
const withTyped = (list: string[], typed: string) => {
  const text = typed.trim()
  return text.length < 2 || list.includes(text) ? list : [...list, text]
}

/** A name that tells feeds apart, also when several of them come from the same sender. */
export function nameOf({ from, subject }: MailChoice, senders: Sender[], folder?: string): string {
  const known = senders.find(({ address }) => address === from[0])
  const sender = known?.name || from[0]
  return [sender, subject[0]].filter(Boolean).join(': ') || folder || t('Emails')
}

/** The choice of emails for a new feed, or for `feed`, and which emails fit it. */
export function useMailChoice(mailbox: string, feed?: Feed) {
  const client = useClient()
  const [choice, setChoice] = useState<MailChoice>(
    feed?.mail ?? { mailbox, folder: 'INBOX', from: [], subject: [] },
  )
  const [sender, setSender] = useState('')
  const [words, setWords] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const whole: MailChoice = {
    ...choice,
    from: withTyped(choice.from, sender),
    subject: withTyped(choice.subject, words),
  }
  const settled = useSettled(whole, 400)
  const folders = useData('mail.folders', { id: choice.mailbox })
  const { data: found, error, isPlaceholderData } = useData('mail.look', settled, { keep: true })
  const isSettled = JSON.stringify(settled) === JSON.stringify(whole)
  const folder = folders.data?.find(({ id }) => id === choice.folder)
  const typed = sender.trim().toLowerCase()
  return {
    ...{ choice, sender, setSender, words, setWords, name, setName, busy, problem },
    folders: folders.data,
    found,
    error: folders.error ?? error,
    /** What is shown belongs to an earlier choice. */
    isLooking: !isSettled || isPlaceholderData || (!found && !error),
    usualName: nameOf(whole, found?.senders ?? [], folder?.name),
    /** Who sent something to this folder and is not chosen yet. */
    senders: (found?.senders ?? []).filter(
      ({ address, name }) =>
        !choice.from.includes(address) && `${name} ${address}`.toLowerCase().includes(typed),
    ),
    change: (patch: Partial<MailChoice>) => setChoice((now) => ({ ...now, ...patch })),
    addSender(address = sender) {
      setSender('')
      setChoice((now) => ({ ...now, from: withTyped(now.from, address) }))
    },
    addWords() {
      setWords('')
      setChoice((now) => ({ ...now, subject: withTyped(now.subject, words) }))
    },
    /** Makes the feed or changes it. Returns its id when it worked. */
    async follow(): Promise<string | undefined> {
      setBusy(true)
      setProblem('')
      const title = name.trim() || nameOf(whole, found?.senders ?? [], folder?.name)
      try {
        const { id } = await client.call('mail.follow', { ...whole, id: feed?.id, name: title })
        play('save')
        return id
      } catch (error) {
        play('error')
        setProblem(messageOf(error))
      } finally {
        setBusy(false)
      }
      return undefined
    },
  }
}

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
