import type { ChatMessage, Output } from '@flugpost/core'
import { useEffect } from 'react'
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
/** One for each chat, because another one can begin while the assistant still writes. */
const lives = store<(Live & { key: number })[]>([])
let asked = 0
const change = (key: number, next: (now: Live) => Partial<Live>) =>
  lives.set((list) => list.map((now) => (now.key === key ? { ...now, ...next(now) } : now)))

export const openChat = (next: Omit<Panel, 'open'> = {}) =>
  chatPanel.set((panel) => ({
    open: true,
    // The same article keeps its conversation.
    chatId: next.chatId ?? (next.articleId === panel.articleId ? panel.chatId : undefined),
    articleId: next.articleId,
    send: next.send,
  }))

/** Leaves the chat as it is, for whoever opens it again. */
export const closeChat = () => chatPanel.set((panel) => ({ ...panel, open: false }))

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
  const now = lives.use().find((live) => live.chatId === chatId)
  const { data: chat } = useData('chat.get', { id: chatId ?? '' }, { enabled: Boolean(chatId) })
  return {
    chatId,
    about: chat?.articleId ?? articleId,
    turns: turnsOf((chatId && chat?.messages) || [], now),
    isLoading: Boolean(chatId) && !chat && !now,
    isBusy: Boolean(now?.isBusy),
  }
}

/** A new chat gets its id with the first sign of an answer. From then on its stored messages can be read. */
function nameChat(chatId: string) {
  const list = lives.get()
  const mine = list.find((live) => !live.chatId)
  if (!mine || list.some((live) => live.chatId === chatId)) return
  change(mine.key, () => ({ chatId }))
  chatPanel.set((panel) => ({ ...panel, chatId }))
}

export function useChatEvents(): void {
  const client = useClient()
  useEffect(
    () =>
      client.subscribe((event) => {
        if (event.type !== 'chat') return
        nameChat(event.chatId)
        const mine = lives.get().find((live) => live.isBusy && live.chatId === event.chatId)
        if (!mine) return
        const { messageId: id, text } = event
        change(mine.key, ({ answers }) => {
          const last = answers.at(-1)
          return {
            answers:
              last?.id === id
                ? answers.with(-1, { id, text: last.text + text })
                : [...answers, { id, text }],
          }
        })
      }),
    [client],
  )
}

/** Shows what comes back while the assistant works. Holds false when that failed. */
async function follow<T>(start: Pick<Live, 'chatId' | 'question'>, work: () => Promise<T | false>) {
  const before = turnsOf(readChat(start.chatId)).length
  const key = ++asked
  lives.set((list) => [
    ...list.filter(({ isBusy, chatId }) => isBusy && chatId !== start.chatId),
    { ...start, key, before, answers: [], isBusy: true },
  ])
  const result = await work()
  if (result !== false) {
    change(key, () => ({ isBusy: false }))
    return result
  }
  const chatId = lives.get().find((live) => live.key === key)?.chatId
  lives.set((list) => list.filter((live) => live.key !== key))
  // The question is back in its field then, so a new chat starts anew. Whoever went on to another chat stays there.
  chatPanel.set((panel) => (panel.chatId === chatId ? { ...panel, chatId: start.chatId } : panel))
  return result
}

export function useSend() {
  const run = useRun()
  return async (text: string) => {
    const { chatId, articleId } = chatPanel.get()
    const input = { chatId, articleId: chatId ? undefined : articleId, text }
    const result = await follow({ chatId, question: text }, () => run('chat.send', input))
    if (result) nameChat(result.chatId)
    return Boolean(result)
  }
}

export function useStop() {
  const run = useRun()
  return () => {
    const id = chatPanel.get().chatId
    if (id) void run('chat.stop', { id })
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
        t('Alert me about night trains.'),
        t('Sort my feeds into folders by topic.'),
        t('Find and add a good feed about astronomy.'),
        t('Make the text bigger.'),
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
  'articles.top': 'Looked at the most reported stories',
  'articles.versions': 'Compared the versions of an article',
  'connections.catalog': 'Looked at the services you can connect',
  'connections.list': 'Looked at your connections',
  'connections.send': 'Sent it',
  'discover.browse': 'Looked through the suggested feeds',
  'discover.find': 'Looked for a feed',
  'feeds.add': 'Added a feed',
  'feeds.find': 'Looked for a feed',
  'feeds.list': 'Looked at your feeds',
  'feeds.move': 'Moved feeds',
  'feeds.refresh': 'Checked your feeds',
  'feeds.remove': 'Unsubscribed from a feed',
  'feeds.replace': 'Replaced a feed',
  'feeds.restore': 'Brought a feed back',
  'feeds.setAside': 'Set a feed aside',
  'feeds.trace': 'Looked where a feed is now',
  'feeds.update': 'Changed a feed',
  'folders.add': 'Created a folder',
  'folders.remove': 'Deleted a folder',
  'folders.restore': 'Brought a folder back',
  'folders.sort': 'Sorted your folders',
  'folders.update': 'Changed a folder',
  'home.get': 'Looked at your home page',
  'notices.list': 'Looked at your alerts',
  'packages.follow': 'Subscribed to new versions',
  'rules.list': 'Looked at your alerts and filters',
  'rules.remove': 'Deleted an alert or filter',
  'rules.save': 'Saved an alert or filter',
  'rules.try': 'Tried an alert or filter',
  'settings.get': 'Looked at your settings',
  'settings.update': 'Changed your settings',
  'stats.reading': 'Looked at your statistics',
  'summaries.create': 'Wrote a summary',
  'summaries.get': 'Read a summary',
  'summaries.list': 'Looked at your summaries',
  'summaries.remove': 'Deleted a summary',
}

/** The same for what did not happen, where the description of a command says too much. */
const wishes: Record<string, string> = {
  'articles.mark': 'Mark articles',
  'articles.markAllRead': 'Mark articles as read',
  'feeds.add': 'Add a feed',
  'feeds.move': 'Move feeds',
  'feeds.update': 'Change a feed',
  'folders.update': 'Change a folder',
  'rules.save': 'Save an alert or filter',
  'settings.update': 'Change your settings',
  'summaries.create': 'Write a summary',
}

export type Step = ChatMessage['steps'][number]

/** What did not happen must not sound as if it did. */
export function stepText({ name, summary, failed }: Step): string {
  if (!failed) return t(done[name] ?? summary)
  const what = t(wishes[name] ?? summary)
  return failed === 'refused'
    ? t('You said no: {what}', { what })
    : t('This did not work: {what}', { what })
}
