import type { ChatMessage, Output, Pending } from '@flugpost/core'
import { useEffect, useState } from 'react'
import { queries, useClient, useData, useRun } from './data.ts'
import { t } from './language.ts'
import { store } from './store.ts'

export interface Panel {
  open: boolean
  chatId?: string
  /** The article the next new chat is about. */
  articleId?: string
  /** Sent as soon as the panel is open. */
  send?: string
}

export const chatPanel = store<Panel>({ open: false })

type Answer = Pick<ChatMessage, 'id' | 'text' | 'steps' | 'pending'> & { isWriting?: boolean }

/** A question with everything the assistant wrote and did for it. */
export interface Turn {
  question: string
  answers: Answer[]
}

/** What was asked last and what came back so far. It stays until the stored messages have all of it. */
export interface Live {
  chatId?: string
  /** A yes or no to the assistant goes on without a new question. */
  question?: string
  /** How many questions the chat had before. */
  before: number
  answers: { id: string; text: string }[]
  isBusy: boolean
}
const live = store<Live | undefined>(undefined)

export const openChat = (next: Omit<Panel, 'open'> = {}) =>
  chatPanel.set((panel) => ({
    open: true,
    // The same article keeps its conversation.
    chatId: next.chatId ?? (next.articleId === panel.articleId ? panel.chatId : undefined),
    articleId: next.articleId,
    send: next.send,
  }))

export const compareQuestion = () =>
  t(
    'Compare how the outlets report on this story. What do they agree on, and where do they differ?',
  )

/** A chat as a list that only ever grows at its end, whether its last messages are stored yet or not. */
export function turnsOf(stored: ChatMessage[], now?: Live): Turn[] {
  const turns: Turn[] = []
  for (const message of stored)
    if (message.role === 'user') turns.push({ question: message.text, answers: [] })
    else turns.at(-1)?.answers.push(message)
  if (!now) return turns
  if (now.question && turns.length === now.before)
    turns.push({ question: now.question, answers: [] })
  const known = new Set(stored.map(({ id }) => id))
  const answers = now.answers.length > 0 ? now.answers : [{ id: '', text: '' }]
  answers.forEach(({ id, text }, index) => {
    const isWriting = now.isBusy && index === answers.length - 1
    if (!known.has(id) && (text || isWriting))
      turns.at(-1)?.answers.push({ id, text, steps: [], isWriting })
  })
  return turns
}

const readChat = (chatId?: string) =>
  queries.getQueryData<Output<'chat.get'>>(['chat.get', { id: chatId }])?.messages ?? []

/** The chat that is open. */
export function useChat() {
  const { chatId, articleId } = chatPanel.use()
  const now = live.use()
  const { data: chat } = useData('chat.get', { id: chatId ?? '' }, { enabled: Boolean(chatId) })
  const isHere = now?.chatId === chatId
  return {
    chatId,
    about: chat?.articleId ?? articleId,
    turns: turnsOf((chatId && chat?.messages) || [], isHere ? now : undefined),
    isLoading: Boolean(chatId) && !chat && !isHere,
    isBusy: Boolean(now?.isBusy),
  }
}

/** A new chat gets its id with the first sign of an answer. From then on its stored messages can be read. */
function nameChat(chatId: string) {
  if (!live.get() || live.get()?.chatId) return
  live.set((now) => now && { ...now, chatId })
  chatPanel.set((panel) => ({ ...panel, chatId }))
}

export function useChatEvents(): void {
  const client = useClient()
  useEffect(
    () =>
      client.subscribe((event) => {
        if (event.type !== 'chat' || !live.get()?.isBusy) return
        nameChat(event.chatId)
        live.set((now) => {
          if (now?.chatId !== event.chatId) return now
          const { messageId: id, text } = event
          const last = now.answers.at(-1)
          return {
            ...now,
            answers:
              last?.id === id
                ? now.answers.with(-1, { id, text: last.text + text })
                : [...now.answers, { id, text }],
          }
        })
      }),
    [client],
  )
}

/** Shows what comes back while the assistant works. Holds false when that failed. */
async function follow<T>(start: Pick<Live, 'chatId' | 'question'>, work: () => Promise<T | false>) {
  const before = turnsOf(readChat(start.chatId)).length
  live.set({ ...start, before, answers: [], isBusy: true })
  const result = await work()
  live.set((now) => (result === false ? undefined : now && { ...now, isBusy: false }))
  return result
}

export function useSend() {
  const run = useRun()
  return async (text: string) => {
    const { chatId, articleId } = chatPanel.get()
    const input = { chatId, articleId: chatId ? undefined : articleId, text }
    const result = await follow({ chatId, question: text }, () => run('chat.send', input))
    if (result) nameChat(result.chatId)
    // The question is back in its field then, so a new chat starts anew as well.
    else chatPanel.set((panel) => ({ ...panel, chatId }))
    return Boolean(result)
  }
}

export const starters = (hasArticle: boolean) =>
  hasArticle
    ? [
        t('What does this mean for me?'),
        t('Explain the background.'),
        t('How do other outlets report on this?'),
        t('Which claims should I check?'),
      ]
    : [
        t('What happened today that I should know?'),
        t('Which of my feeds do I hardly read?'),
        t('Alert me about security flaws in Linux, at most twice a day.'),
        t('Find and add a good feed about astronomy.'),
        t('How do I save articles to Obsidian?'),
      ]

/** Says yes or no to what the assistant wants to change. */
export function useAnswer() {
  const run = useRun()
  return (chatId: string, callIds: string[]) =>
    follow({ chatId }, () => run('chat.confirm', { chatId, callIds }))
}

/** What the assistant did, for someone who does not know the commands behind it. */
const done: Record<string, string> = {
  'ai.assign': 'Chose a model',
  'ai.state': 'Looked at your AI connections',
  'articles.countUnread': 'Counted your unread articles',
  'articles.get': 'Read an article',
  'articles.list': 'Looked through your articles',
  'articles.loadFull': 'Loaded a whole article',
  'articles.mark': 'Marked articles',
  'articles.markAllRead': 'Marked articles as read',
  'articles.note': 'Wrote a note',
  'articles.rewrite': 'Rewrote an article',
  'connections.catalog': 'Looked at the services you can connect',
  'connections.list': 'Looked at your connections',
  'connections.send': 'Sent it',
  'discover.browse': 'Looked through the suggested feeds',
  'feeds.add': 'Subscribed to a feed',
  'feeds.find': 'Looked for a feed',
  'feeds.list': 'Looked at your feeds',
  'feeds.refresh': 'Checked your feeds',
  'feeds.remove': 'Unsubscribed from a feed',
  'feeds.replace': 'Replaced a feed',
  'feeds.restore': 'Brought a feed back',
  'feeds.setAside': 'Set a feed aside',
  'feeds.trace': 'Looked where a feed is now',
  'feeds.update': 'Changed a feed',
  'folders.add': 'Created a folder',
  'folders.remove': 'Deleted a folder',
  'folders.update': 'Changed a folder',
  'home.get': 'Looked at your home page',
  'notices.list': 'Looked at your alerts',
  'rules.list': 'Looked at your rules',
  'rules.remove': 'Deleted a rule',
  'rules.save': 'Saved a rule',
  'rules.try': 'Tried a rule',
  'settings.get': 'Looked at your settings',
  'settings.update': 'Changed your settings',
  'stats.reading': 'Looked at your statistics',
  'summaries.create': 'Wrote a summary',
  'summaries.get': 'Read a summary',
  'summaries.list': 'Looked at your summaries',
  'summaries.remove': 'Deleted a summary',
}

export type Step = ChatMessage['steps'][number]

/** What did not happen must not sound as if it did. */
export function stepText({ name, summary, failed }: Step): string {
  if (!failed) return t(done[name] ?? summary)
  const what = wishOf(name, summary)
  return failed === 'refused'
    ? t('You said no: {what}', { what })
    : t('This did not work: {what}', { what })
}

const wishOf = (name: string, summary: string) =>
  t(name === 'settings.update' ? 'Change your settings' : summary)

/** What the assistant wants to do, with the names of what it is about. */
export function askText({ name, summary, about = [] }: Pending): string {
  const names = about.slice(0, namesInText).join(', ')
  const rest = about.length - namesInText
  return [wishOf(name, summary), rest > 0 ? t('{names} and {n} more', { names, n: rest }) : names]
    .filter(Boolean)
    .join(': ')
}
const namesInText = 5

const words = (name: string) => {
  const text = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** The same words as in the forms, so that a person knows what they agree to. */
const fieldNames: Record<string, string> = {
  kind: 'What to do',
  terms: 'Words',
  match: 'How many of the words',
  fields: 'Where to look',
  maxPerDay: 'At most each day',
  question: 'Question to the AI',
  enabled: 'Switched on',
  url: 'Address',
  sort: 'Order',
}
const valueNames: Record<string, Record<string, string>> = {
  kind: { alert: 'Alert you', mute: 'Hide the articles', save: 'Bookmark the articles' },
  match: { any: 'One is enough', all: 'All of them' },
}
const nameOf = (path: string[]) =>
  path
    // Only the engine knows this part.
    .filter((key) => key !== 'spec')
    .map((key, index, { length }) =>
      fieldNames[key] && index === length - 1 ? t(fieldNames[key]) : words(key),
    )
    .join(', ')

const inWords = (value: unknown): string =>
  Array.isArray(value)
    ? value.map(inWords).join(', ')
    : value === true
      ? t('on')
      : value === false
        ? t('off')
        : String(value)

/** What exactly would be sent, as pairs of a name and a value instead of code. */
function askLines({ input, about = [] }: Pending): [name: string, value: string][] {
  const lines: [string, string][] = []
  const walk = (value: unknown, path: string[]) => {
    if (typeof value === 'object' && value !== null && !Array.isArray(value))
      for (const [key, inner] of Object.entries(value)) {
        // The names of what the ids stand for are already in the question.
        if (!/^ids?$|Ids?$/.test(key)) walk(inner, [...path, key])
      }
    else if (value !== null && !(Array.isArray(value) && value.length === 0)) {
      const named = valueNames[path.at(-1) ?? '']?.[String(value)]
      lines.push([nameOf(path), named ? t(named) : inWords(value)])
    }
  }
  walk(input, [])
  const names: typeof lines = about.length > namesInText ? [[t('All'), about.join(', ')]] : []
  return [...names, ...(lines[0]?.[0] ? lines : [])]
}

/** A long question starts short, but says so. Nobody should agree to something they were not shown. */
export function useAskLines(question: Pending) {
  const [isOpen, setOpen] = useState(false)
  const all = askLines(question)
  const isLong = all.length > 12 || all.some(([, value]) => value.length > 240)
  const lines =
    isLong && !isOpen ? all.slice(0, 12).map(([name, value]) => [name, cut(value)]) : all
  return { lines, more: isLong && !isOpen ? () => setOpen(true) : undefined }
}
const cut = (text: string) => (text.length > 240 ? `${text.slice(0, 240)}…` : text)
