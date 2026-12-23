import { useClient, useData, useRun } from '@flugpost/app/data'
import { shortTime, t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import type { Pending } from '@flugpost/core'
import { ArrowUp, Check, History, Maximize2, Plus, ShieldQuestion, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { navigate } from '../app/router.ts'
import { AiText } from '../reading/Content.tsx'
import { Button, cx, IconButton, Menu, Spinner, useConfirm } from '../ui/index.tsx'

interface Panel {
  open: boolean
  chatId?: string
  /** The article the next new chat is about. */
  articleId?: string
  /** Sent as soon as the panel is open. */
  send?: string
}

export const chatPanel = store<Panel>({ open: false })

/** What the assistant has written so far, while it is still writing. */
const live = store<{ chatId?: string; text: string; question?: string } | undefined>(undefined)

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

function useSend() {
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

const starters = (hasArticle: boolean) =>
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

export function Chat({ page }: { page?: boolean }) {
  const { chatId, articleId, send: waiting } = chatPanel.use()
  const writing = live.use()
  const { data: ai } = useData('ai.state')
  const { data: chat } = useData('chat.get', { id: chatId ?? '' }, { enabled: Boolean(chatId) })
  const about = chat?.articleId ?? articleId
  const { data: article } = useData(
    'articles.get',
    { id: about ?? '' },
    { enabled: Boolean(about) },
  )
  const send = useSend()
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const messages = chatId ? (chat?.messages ?? []) : []
  const ready = Boolean(ai?.ready.chat)

  useEffect(() => {
    if (!waiting || !ready) return
    chatPanel.set((panel) => ({ ...panel, send: undefined }))
    void send(waiting)
  }, [waiting, ready, send])

  // biome-ignore lint/correctness/useExhaustiveDependencies: every new part scrolls into view
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, writing?.text, writing?.question])

  const submit = async (value: string) => {
    if (!value.trim() || writing) return
    setText('')
    if (!(await send(value.trim()))) setText(value)
  }

  // The question is already stored while the answer is still being written. It should not appear twice.
  const lastUser = messages.findLast(({ role }) => role === 'user')
  const showQuestion = writing?.question && lastUser?.text !== writing.question

  if (ai && !ready)
    return (
      <div className="grid gap-4 p-6">
        <p className="head text-xl">{t('Connect an AI to use the assistant')}</p>
        <p className="text-muted leading-relaxed">
          {t(
            'It answers questions about your articles, compares outlets, and can set up feeds, alerts and settings for you. There are free ways to connect one.',
          )}
        </p>
        <Button
          look="solid"
          className="justify-self-start"
          onClick={() => {
            chatPanel.set({ open: false })
            navigate({ view: 'settings', id: 'ai' })
          }}
        >
          {t('Connect an AI')}
        </Button>
      </div>
    )

  return (
    <div className={cx('flex min-h-0 flex-1 flex-col', page && 'mx-auto w-full max-w-3xl')}>
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4"
        aria-live="polite"
      >
        {article && (
          <a
            href={`#/home/read/${encodeURIComponent(article.id)}`}
            className="mb-5 block rounded-ui border border-line px-4 py-3 text-sm leading-snug hover:bg-raised"
          >
            <span className="block text-muted">{t('About')}</span>
            <span className="font-semibold">{article.title}</span>
          </a>
        )}
        {messages.length === 0 && !writing && (
          <div className="grid justify-items-start gap-2">
            <p className="head mb-2 text-xl">
              {t(article ? 'Ask about this article' : 'What do you want to know?')}
            </p>
            {starters(Boolean(article)).map((question) => (
              <button
                key={question}
                type="button"
                className="rounded-ui border border-line px-3.5 py-2 text-start text-[0.9375rem] leading-snug hover:bg-raised"
                onClick={() => void submit(question)}
              >
                {question}
              </button>
            ))}
          </div>
        )}
        <div className="grid gap-5">
          {messages.map((message) =>
            message.role === 'user' ? (
              <Question key={message.id} text={message.text} />
            ) : (
              <div key={message.id} className="grid gap-3">
                <Steps steps={message.steps} />
                {message.text && <AiText text={message.text} small />}
                {message.pending && chatId && <Confirm chatId={chatId} pending={message.pending} />}
              </div>
            ),
          )}
          {showQuestion && <Question text={writing.question ?? ''} />}
          {writing &&
            (writing.text ? (
              <AiText text={writing.text} small />
            ) : (
              <span role="status" className="flex items-center gap-2 text-muted">
                <Spinner /> {t('Thinking')}
              </span>
            ))}
        </div>
        <div ref={end} />
      </div>
      <form
        className="flex-none border-line border-t p-3"
        onSubmit={(event) => {
          event.preventDefault()
          void submit(text)
        }}
      >
        <div className="flex items-end gap-2">
          <textarea
            aria-label={t('Your question')}
            placeholder={t('Ask or tell me what to change')}
            className="input !min-h-10 resize-none"
            rows={1}
            value={text}
            // biome-ignore lint/a11y/noAutofocus: the person opened the chat to write
            autoFocus={matchMedia('(pointer: fine)').matches}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void submit(text)
              }
            }}
          />
          <Button
            look="solid"
            type="submit"
            aria-label={t('Send')}
            disabled={!text.trim() || Boolean(writing)}
            className="!px-2.5"
          >
            <ArrowUp className="size-5" />
          </Button>
        </div>
      </form>
    </div>
  )
}

const Question = ({ text }: { text: string }) => (
  <p className="max-w-[85%] justify-self-end whitespace-pre-wrap rounded-ui bg-raised px-4 py-2.5 leading-relaxed">
    {text}
  </p>
)

function Steps({ steps }: { steps: { name: string; summary: string; failed?: boolean }[] }) {
  if (steps.length === 0) return null
  return (
    <ul className="grid gap-1 text-muted text-sm">
      {steps.map((step, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: steps are only ever added
        <li key={index} className="flex items-start gap-2">
          {step.failed ? (
            <X role="img" aria-label={t('Failed')} className="mt-0.5 size-4 flex-none text-alert" />
          ) : (
            <Check aria-hidden className="mt-0.5 size-4 flex-none text-ai" />
          )}
          {step.summary}
        </li>
      ))}
    </ul>
  )
}

/** The assistant wants to change or delete something and waits for a yes. */
function Confirm({ chatId, pending }: { chatId: string; pending: Pending[] }) {
  const run = useRun()
  const [busy, setBusy] = useState(false)
  const answer = async (yes: boolean) => {
    setBusy(true)
    live.set({ chatId, text: '' })
    await run('chat.confirm', { chatId, callIds: yes ? pending.map(({ callId }) => callId) : [] })
    live.set(undefined)
    setBusy(false)
  }
  return (
    <div className="grid gap-3 rounded-ui border border-accent p-4">
      <p className="flex items-center gap-2 font-semibold">
        <ShieldQuestion className="size-5 text-accent" /> {t('May I do this?')}
      </p>
      <ul className="grid gap-2 text-[0.9375rem]">
        {pending.map(({ callId, summary, input }) => (
          <li key={callId}>
            {summary}
            <InputView input={input} />
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button look="solid" small disabled={busy} onClick={() => void answer(true)}>
          {t('Yes, do it')}
        </Button>
        <Button small disabled={busy} onClick={() => void answer(false)}>
          {t('No')}
        </Button>
      </div>
    </div>
  )
}

/** What exactly would be sent, without the punctuation of code. */
function InputView({ input }: { input: unknown }) {
  const lines: [string, string][] = []
  const walk = (value: unknown, path: string) => {
    if (typeof value === 'object' && value !== null && !Array.isArray(value))
      for (const [key, inner] of Object.entries(value)) walk(inner, path ? `${path}, ${key}` : key)
    else lines.push([path, Array.isArray(value) ? value.map(String).join(', ') : String(value)])
  }
  walk(input, '')
  if (lines.length === 0 || !lines[0]?.[0]) return null
  return (
    <dl className="mt-1 text-muted text-sm">
      {lines.slice(0, 12).map(([name, value]) => (
        <div key={name} className="flex gap-2">
          <dt>{name}:</dt>
          <dd className="min-w-0 break-words text-ink">{value.slice(0, 200)}</dd>
        </div>
      ))}
    </dl>
  )
}

function ChatTools({ page }: { page?: boolean }) {
  const { data: chats } = useData('chat.list')
  const { chatId } = chatPanel.use()
  const run = useRun()
  const [dialog, confirm] = useConfirm()
  const show = (next: Partial<Panel>) =>
    chatPanel.set((panel) => ({
      open: panel.open,
      chatId: undefined,
      articleId: undefined,
      ...next,
    }))
  return (
    <>
      <IconButton label={t('New chat')} onClick={() => show({})}>
        <Plus className="size-5" />
      </IconButton>
      <Menu
        label={t('Earlier chats')}
        trigger={<History className="size-[1.15rem]" />}
        items={
          chats?.length
            ? chats.slice(0, 20).map((chat) => ({
                label: chat.title,
                hint: shortTime(chat.updatedAt),
                checked: chat.id === chatId,
                run: () => show({ chatId: chat.id, articleId: chat.articleId ?? undefined }),
              }))
            : [{ heading: t('No earlier chats') }]
        }
      />
      {chatId && (
        <IconButton
          label={t('Delete this chat')}
          onClick={async () => {
            if (!(await confirm({ title: t('Delete this chat?'), action: t('Delete') }))) return
            await run('chat.remove', { id: chatId })
            show({})
          }}
        >
          <Trash2 className="size-[1.1rem]" />
        </IconButton>
      )}
      {!page && (
        <IconButton
          label={t('Open as a page')}
          className="max-md:hidden"
          onClick={() => {
            chatPanel.set((panel) => ({ ...panel, open: false }))
            navigate({ view: 'chat' })
          }}
        >
          <Maximize2 className="size-[1.05rem]" />
        </IconButton>
      )}
      {dialog}
    </>
  )
}

/** The assistant next to the article, so both stay visible. */
export function ChatPanel() {
  const { open } = chatPanel.use()
  const panel = useRef<HTMLElement>(null)
  const close = () => chatPanel.set((now) => ({ ...now, open: false }))
  useEffect(() => {
    if (!open) return
    const before = document.activeElement
    return () => {
      if (before instanceof HTMLElement) before.focus()
    }
  }, [open])
  if (!open) return null
  return (
    <aside
      ref={panel}
      aria-label={t('Assistant')}
      className="chat-panel"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          close()
        }
      }}
    >
      <header className="pane-head">
        <h2 className="head flex-1 text-lg">{t('Assistant')}</h2>
        <ChatTools />
        <IconButton label={t('Close')} onClick={close}>
          <X className="size-5" />
        </IconButton>
      </header>
      <Chat />
    </aside>
  )
}

export function ChatPage() {
  return (
    <div className="page-fill panel">
      <header className="pane-head">
        <h1 className="head flex-1 text-lg">{t('Assistant')}</h1>
        <ChatTools page />
      </header>
      <Chat page />
    </div>
  )
}
