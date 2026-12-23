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

/** What exactly would be sent, as pairs of a name and a value instead of code. */
export function inputLines(input: unknown): [string, string][] {
  const lines: [string, string][] = []
  const walk = (value: unknown, path: string) => {
    if (typeof value === 'object' && value !== null && !Array.isArray(value))
      for (const [key, inner] of Object.entries(value)) walk(inner, path ? `${path}, ${key}` : key)
    else lines.push([path, Array.isArray(value) ? value.map(String).join(', ') : String(value)])
  }
  walk(input, '')
  return lines[0]?.[0] ? lines.slice(0, 12).map(([name, value]) => [name, value.slice(0, 200)]) : []
}
