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

type Answer = Pick<ChatMessage, 'id' | 'text' | 'steps' | 'pending' | 'isCut'> & {
  isWriting?: boolean
}

/** A question with everything the assistant wrote and did for it. */
export interface Turn {
  question: string
  answers: Answer[]
}

/** What was asked last and what came back so far. It stays until the stored messages have all of it. */
export interface Live {
  key: number
  chatId?: string
  /** A yes or no to the assistant goes on without a new question. */
  question?: string
  /** How many questions the chat had before. */
  before: number
  answers: { id: string; text: string }[]
  isBusy: boolean
  hasFailed?: boolean
}
/** Each chat goes on by itself. A new one is without its id at first. */
const lives = store<Live[]>([])
const liveOf = (chatId?: string) => lives.get().find((live) => live.chatId === chatId)
const change = (key: number, next: Partial<Live>) =>
  lives.set((all) => all.map((live) => (live.key === key ? { ...live, ...next } : live)))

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
  queries.getQueryData<Output<'chat.get'>>(['chat.get', { id: chatId }])

/** The chat that is open. */
export function useChat() {
  const { chatId, articleId } = chatPanel.use()
  const now = lives.use().find((live) => live.chatId === chatId)
  const { data: chat } = useData('chat.get', { id: chatId ?? '' }, { enabled: Boolean(chatId) })
  const turns = turnsOf((chatId && chat?.messages) || [], now)
  const isBusy = Boolean(now?.isBusy)
  // A server that could not be reached does not know the question.
  const isUnsent = now?.hasFailed && turns.at(-1)?.answers.length === 0
  return {
    chatId,
    about: chat?.articleId ?? articleId,
    turns,
    isLoading: Boolean(chatId) && !chat && !now,
    isBusy,
    /** The last question of the chat, when it can be asked again. */
    unanswered: !isBusy && (chat?.isUnanswered || isUnsent) ? turns.at(-1)?.question : undefined,
  }
}

/** A new chat gets its id as soon as its question is stored. From then on its messages can be read. */
function nameChat(chatId: string) {
  const unnamed = liveOf()
  if (!unnamed || liveOf(chatId)) return
  change(unnamed.key, { chatId })
  chatPanel.set((panel) => (panel.chatId ? panel : { ...panel, chatId }))
}

export function useChatEvents(): void {
  const client = useClient()
  useEffect(
    () =>
      client.subscribe((event) => {
        if (event.type !== 'chat') return
        const { chatId, messageId: id, text } = event
        // Words may also belong to a chat in another window.
        if (!id) return nameChat(chatId)
        const now = liveOf(chatId)
        if (!now?.isBusy) return
        const last = now.answers.at(-1)
        change(now.key, {
          answers:
            last?.id === id
              ? now.answers.with(-1, { id, text: last.text + text })
              : [...now.answers, { id, text }],
        })
      }),
    [client],
  )
}

let lastKey = 0

/** Shows what comes back while the assistant works. Holds false when a question did not get into a chat. */
async function follow(
  { chatId, question }: Pick<Live, 'chatId' | 'question'>,
  work: () => Promise<boolean>,
) {
  const { messages = [], isUnanswered } = readChat(chatId) ?? {}
  const turns = turnsOf(messages)
  // A question that is asked again stands there already.
  const isAgain = isUnanswered && turns.at(-1)?.question === question
  const before = turns.length - (isAgain ? 1 : 0)
  const key = ++lastKey
  lives.set((all) => [
    ...all.filter((live) => live.chatId !== chatId),
    { key, chatId, question, before, answers: [], isBusy: true },
  ])
  const isDone = await work()
  change(key, isDone ? { isBusy: false } : { isBusy: false, hasFailed: true, answers: [] })
  const isLost = lives.get().some((live) => live.key === key && !live.chatId)
  if (isLost) lives.set((all) => all.filter((live) => live.key !== key))
  return !isLost
}

export function useSend() {
  const run = useRun()
  return (text: string) => {
    const { chatId, articleId } = chatPanel.get()
    const input = { chatId, articleId: chatId ? undefined : articleId, text }
    return follow({ chatId, question: text }, async () => {
      const sent = await run('chat.send', input)
      if (sent) nameChat(sent.chatId)
      return sent !== false
    })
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
        t('Sort my feeds into folders by topic.'),
        t('Find and add a good feed about astronomy.'),
        t('How do I save articles to Obsidian?'),
      ]

/** Says yes or no to what the assistant wants to change. */
export function useAnswer() {
  const run = useRun()
  return (chatId: string, callIds: string[]) =>
    follow({ chatId }, async () => (await run('chat.confirm', { chatId, callIds })) !== false)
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
  'connections.catalog': 'Looked at the services you can connect',
  'connections.list': 'Looked at your connections',
  'connections.send': 'Sent it',
  'discover.browse': 'Looked through the suggested feeds',
  'discover.find': 'Looked for a feed',
  'feeds.add': 'Subscribed to a feed',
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
  'folders.sort': 'Sorted your folders',
  'folders.update': 'Changed a folder',
  'home.get': 'Looked at your home page',
  'notices.list': 'Looked at your alerts',
  'packages.follow': 'Subscribed to new versions',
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

/** The same for what did not happen, where the description of a command says too much. */
const wishes: Record<string, string> = {
  'articles.mark': 'Mark articles',
  'articles.markAllRead': 'Mark articles as read',
  'feeds.add': 'Subscribe to a feed',
  'feeds.move': 'Move feeds',
  'feeds.update': 'Change a feed',
  'folders.update': 'Change a folder',
  'rules.save': 'Save a rule',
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
