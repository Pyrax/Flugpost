import type { ChatMessage, Output } from '@flugpost/core'
import { useEffect } from 'react'
import { queries, useClient, useData, useRun } from './data.ts'
import { t } from './language.ts'
import { store } from './store.ts'
import { toast } from './toast.ts'
import { keepUnsent, lastUnsent, moveUnsent, type Place, unsentIn } from './unsent.ts'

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
  chatPanel.set((panel) => {
    // A question that somebody has begun is still there, with its article.
    const isAny = !next.chatId && !next.articleId && !next.send
    if (isAny && unsentIn(panel)) return { ...panel, open: true }
    return {
      open: true,
      // The same article keeps its conversation.
      chatId: next.chatId ?? (next.articleId === panel.articleId ? panel.chatId : undefined),
      articleId: next.articleId,
      send: next.send,
    }
  })

/** After the app was closed, the assistant opens where someone has typed something and not sent it. */
export const returnToUnsent = () =>
  chatPanel.set((panel) =>
    panel.chatId || panel.send || lives.get().length > 0
      ? panel
      : { ...panel, ...lastUnsent(panel) },
  )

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
  queries.getQueryData<Output<'chat.get'>>(['chat.get', { id: chatId }])

/** The chat that is open. */
export function useChat() {
  const { chatId, articleId } = chatPanel.use()
  const now = lives.use().find((live) => live.chatId === chatId)
  const { data: chat, error } = useData(
    'chat.get',
    { id: chatId ?? '' },
    { enabled: Boolean(chatId) },
  )
  // Such as one that was deleted in another browser, where this one led back to a question that was never sent.
  const isGone = !chat && !now && (error as { status?: number } | null)?.status === 404
  useEffect(() => {
    if (!isGone) return
    const { chatId, ...panel } = chatPanel.get()
    moveUnsent({ chatId }, panel)
    chatPanel.set(panel)
  }, [isGone])
  const turns = turnsOf((chatId && chat?.messages) || [], now)
  const isBusy = Boolean(now?.isBusy)
  return {
    chatId,
    about: chat?.articleId ?? articleId,
    turns,
    isLoading: Boolean(chatId) && !chat && !now,
    isBusy,
    /** The last question of the chat, when it can be asked again. */
    unanswered: !isBusy && chat?.isUnanswered ? turns.at(-1)?.question : undefined,
  }
}

/** A new chat gets its id as soon as its question is stored. From then on its messages can be read. */
function nameChat(chatId: string) {
  const list = lives.get()
  const mine = list.find((live) => !live.chatId)
  if (!mine || list.some((live) => live.chatId === chatId)) return
  change(mine.key, () => ({ chatId }))
  const panel = chatPanel.get()
  if (panel.chatId) return
  moveUnsent(panel, { ...panel, chatId })
  chatPanel.set({ ...panel, chatId })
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
        const mine = lives.get().find((live) => live.isBusy && live.chatId === chatId)
        if (!mine) return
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

/** Shows what comes back while the assistant works. Holds false when the question is not in a chat after a failure. */
async function follow(start: Place & Pick<Live, 'question'>, work: () => Promise<boolean>) {
  const { messages = [], isUnanswered } = readChat(start.chatId) ?? {}
  const turns = turnsOf(messages)
  // A question that is asked again stands there already.
  const isAgain = Boolean(isUnanswered) && turns.at(-1)?.question === start.question
  const before = turns.length - (isAgain ? 1 : 0)
  const key = ++asked
  lives.set((list) => [
    ...list.filter(({ isBusy, chatId }) => isBusy && chatId !== start.chatId),
    { ...start, key, before, answers: [], isBusy: true },
  ])
  if (await work()) {
    change(key, () => ({ isBusy: false }))
    return true
  }
  const failed = lives.get().find((live) => live.key === key)
  lives.set((list) => list.filter((live) => live.key !== key))
  // Once the assistant has looked something up, the question stays in its chat with that, and can be asked again there.
  if (isAgain || (failed && failed.answers.length > 1)) return true
  // The question is back in its field then, so a new chat starts anew. Whoever went on to another chat stays there.
  chatPanel.set((panel) =>
    panel.chatId === failed?.chatId ? { ...panel, chatId: start.chatId } : panel,
  )
  if (failed) moveUnsent({ ...start, chatId: failed.chatId }, start)
  if (start.question) {
    // What was typed in the meantime stays below it.
    const typed = unsentIn(start)
    keepUnsent(start, typed.trim() ? `${start.question}\n\n${typed}` : start.question)
  }
  return false
}

export function useSend() {
  const run = useRun()
  return (text: string) => {
    const { chatId, articleId } = chatPanel.get()
    const input = { chatId, articleId: chatId ? undefined : articleId, text }
    return follow({ chatId, articleId, question: text }, async () => {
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
        t('Alert me about night trains.'),
        t('Sort my feeds into folders by topic.'),
        t('Find and add a good feed about astronomy.'),
        t('Make the text bigger.'),
      ]

/** Says yes or no to what the assistant wants to change. */
export function useAnswer() {
  const run = useRun()
  return (chatId: string, callIds: string[]) =>
    follow({ chatId }, async () => (await run('chat.confirm', { chatId, callIds })) !== false)
}

/** Takes back what the assistant did in these steps. */
export function useUndo() {
  const run = useRun()
  return async (chatId: string, steps: string[]): Promise<boolean> => {
    const done = await run('chat.undo', { chatId, steps })
    if (done && !done.isWhole) toast(t('What has changed again since then stays as it is.'))
    return Boolean(done)
  }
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
  // Or as unread, when it undid that.
  'articles.markAllRead': 'Marked articles',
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
  'articles.markAllRead': 'Mark articles',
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
export function stepText({ name, summary, failed, undone }: Step): string {
  const what = t(done[name] ?? summary)
  if (undone === 'part')
    return t('{what} (undone, except for what has changed again since then)', { what })
  if (undone) return t('{what} (undone)', { what })
  if (!failed) return what
  const wish = t(wishes[name] ?? summary)
  return failed === 'refused'
    ? t('Not done: {what}', { what: wish })
    : t('This did not work: {what}', { what: wish })
}
