import type { Pending } from '@flugpost/core'
import { useEffect } from 'react'
import { useClient, useRun } from './data.ts'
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

/** What the assistant has written so far, while it is still writing. */
export const live = store<{ chatId?: string; text: string; question?: string } | undefined>(
  undefined,
)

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

export function useChatEvents(): void {
  const client = useClient()
  useEffect(
    () =>
      client.subscribe((event) => {
        if (event.type !== 'chat') return
        live.set((now) =>
          now && (!now.chatId || now.chatId === event.chatId)
            ? { ...now, chatId: event.chatId, text: now.text + event.text }
            : now,
        )
      }),
    [client],
  )
}

export function useSend() {
  const run = useRun()
  return async (text: string) => {
    const { chatId, articleId } = chatPanel.get()
    live.set({ chatId, text: '', question: text })
    const result = await run('chat.send', {
      chatId,
      articleId: chatId ? undefined : articleId,
      text,
    })
    if (result) chatPanel.set((panel) => ({ ...panel, chatId: result.chatId, send: undefined }))
    live.set(undefined)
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
      ]

/** Says yes or no to what the assistant wants to change. */
export function useAnswer() {
  const run = useRun()
  return async (chatId: string, callIds: string[]) => {
    live.set({ chatId, text: '' })
    await run('chat.confirm', { chatId, callIds })
    live.set(undefined)
  }
}

/** What the assistant did, for someone who does not know the commands behind it. */
const done: Record<string, string> = {
  'ai.assign': 'Chose a model',
  'ai.state': 'Looked at your AI connections',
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
  'feeds.restore': 'Brought a feed back',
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

export const stepText = ({ name, summary }: { name: string; summary: string }) =>
  t(done[name] ?? summary)

/** What the assistant wants to do, with the names of what it is about. */
export const askText = ({ name, summary, about }: Pending) =>
  [t(name === 'settings.update' ? 'Change your settings' : summary), about?.join(', ')]
    .filter(Boolean)
    .join(': ')

const words = (name: string) => {
  const text = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const inWords = (value: unknown): string =>
  Array.isArray(value)
    ? value.map(inWords).join(', ')
    : value === true
      ? t('on')
      : value === false
        ? t('off')
        : String(value)

/** What exactly would be sent, as pairs of a name and a value instead of code. */
export function inputLines(input: unknown): [string, string][] {
  const lines: [string, string][] = []
  const walk = (value: unknown, path: string) => {
    if (typeof value === 'object' && value !== null && !Array.isArray(value))
      for (const [key, inner] of Object.entries(value)) {
        // The names of what the ids stand for are already in the question.
        if (!/^ids?$|Ids?$/.test(key)) walk(inner, path ? `${path}, ${key}` : key)
      }
    else if (value !== null) lines.push([words(path), inWords(value)])
  }
  walk(input, '')
  return lines[0]?.[0] ? lines.slice(0, 12).map(([name, value]) => [name, value.slice(0, 200)]) : []
}
