import { askText, useAskLines } from '@flugpost/app/asking'
import {
  chatPanel,
  type Panel,
  type Step,
  starters,
  stepText,
  type Turn,
  useAnswer,
  useChat,
  useSend,
} from '@flugpost/app/chat'
import { langOf } from '@flugpost/app/content'
import { useData, useRun } from '@flugpost/app/data'
import { shortTime, t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { useWriting } from '@flugpost/app/writing'
import type { Pending } from '@flugpost/core'
import { ArrowUp, Check, History, Maximize2, Plus, ShieldQuestion, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { softly } from '../app/moves.ts'
import { isNarrow, isTouch } from '../app/platform.ts'
import { navigate, pathOf, readRoute, useLayer } from '../app/router.ts'
import { AiText } from '../reading/Content.tsx'
import { isPrivate, PrivateEmail } from '../reading/Email.tsx'
import { Button, cx, IconButton, Spinner, useConfirm } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'

function Chat({ page }: { page?: boolean }) {
  const { send: waiting } = chatPanel.use()
  const { chatId, about, turns, isLoading, isBusy } = useChat()
  const { data: ai } = useData('ai.state')
  const { data: article } = useData(
    'articles.get',
    { id: about ?? '' },
    { enabled: Boolean(about) },
  )
  const send = useSend()
  const [text, setText] = useState('')
  const talk = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const ready = Boolean(ai?.ready.chat)

  useEffect(() => {
    if (!waiting || !ready) return
    chatPanel.set((panel) => ({ ...panel, send: undefined }))
    void send(waiting)
  }, [waiting, ready, send])

  // A chat opens at its end. A new question moves to the top, and its answer then grows below without moving anything.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only another chat or a new question scrolls
  useLayoutEffect(() => {
    const isNew = isBusy && turns.length > 1
    const top = talk.current?.scrollHeight
    talk.current?.scrollTo({ top, behavior: isNew ? 'smooth' : 'instant' })
  }, [chatId, turns.length])

  // Whoever has a keyboard writes on, also after a button took the focus with it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new chat, question and answer to one
  useEffect(() => {
    if (!isTouch()) field.current?.focus()
  }, [chatId, about, turns.length, ready, isBusy])

  const submit = async (value: string) => {
    if (!value.trim() || isBusy) return
    setText('')
    // The keyboard of a phone would cover the answer.
    if (isTouch() && document.activeElement instanceof HTMLElement) document.activeElement.blur()
    if (!(await send(value.trim()))) setText(value)
  }

  if (ai && !ready)
    return (
      <div className="grid gap-4 p-6">
        <p className="head text-xl">{t('Connect an AI to use the assistant')}</p>
        <p className="text-muted leading-relaxed">
          {t(
            'It answers questions about your articles, compares outlets, and can set up feeds, folders, alerts and settings for you. It asks before every change. There are free ways to connect one.',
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
        ref={talk}
        className="talk min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4"
        aria-live="polite"
      >
        {article && (
          <a
            href={pathOf({ view: 'home', article: article.id })}
            className="mb-5 block rounded-ui border border-line px-4 py-3 text-sm leading-snug hover:bg-raised"
          >
            <span className="block text-muted">{t('About')}</span>
            <span
              className="outside wrap-anywhere block font-semibold"
              lang={langOf(article, 'title')}
              dir="auto"
            >
              {article.title}
            </span>
          </a>
        )}
        {turns.length === 0 && article && isPrivate(article) && <PrivateEmail article={article} />}
        {turns.length === 0 && !isLoading && !isPrivate(article) && (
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
        {turns.map((turn, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: turns are only ever added
          <TurnView key={index} turn={turn} />
        ))}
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
            ref={field}
            aria-label={t('Your question')}
            placeholder={t('Ask or tell me what to change')}
            className="input !min-h-10 resize-none"
            rows={1}
            value={text}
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
            disabled={!text.trim() || isBusy}
            className="!px-2.5"
          >
            <ArrowUp className="size-5" />
          </Button>
        </div>
      </form>
    </div>
  )
}

const TurnView = ({ turn: { question, answers } }: { turn: Turn }) => (
  <section className="turn">
    <p className="max-w-[85%] justify-self-end whitespace-pre-wrap rounded-ui bg-raised px-4 py-2.5 leading-relaxed">
      {question}
    </p>
    {answers.map((answer) => (
      <Answer key={answer.id} {...answer} />
    ))}
  </section>
)

function Answer({ text, steps, pending, isWriting = false }: Turn['answers'][number]) {
  const { chatId } = chatPanel.use()
  const shown = useWriting(text, isWriting)
  const isWhole = shown === text
  return (
    <div className="grid grid-cols-1 gap-3">
      {shown ? (
        <AiText text={shown} small />
      ) : (
        isWriting && (
          <span role="status" className="flex items-center gap-2 text-muted">
            <Spinner /> {t('Thinking')}
          </span>
        )
      )}
      {isWhole && <Steps steps={steps} />}
      {isWhole && pending && chatId && <Confirm chatId={chatId} pending={pending} />}
    </div>
  )
}

function Steps({ steps }: { steps: Step[] }) {
  if (steps.length === 0) return null
  return (
    <ul className="grid gap-1 text-muted text-sm">
      {steps.map((step, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: steps are only ever added
        <li key={index} className="flex items-start gap-2">
          {step.failed ? (
            <X aria-hidden className="mt-0.5 size-4 flex-none text-alert" />
          ) : (
            <Check aria-hidden className="mt-0.5 size-4 flex-none text-ai" />
          )}
          {stepText(step)}
        </li>
      ))}
    </ul>
  )
}

/** The assistant wants to change or delete something and waits for a yes. */
function Confirm({ chatId, pending }: { chatId: string; pending: Pending[] }) {
  const say = useAnswer()
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // Nothing goes on without an answer to this, so it has to be seen.
  useEffect(() => {
    void box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [])
  const answer = async (yes: boolean) => {
    setBusy(true)
    await say(chatId, yes ? pending.map(({ callId }) => callId) : [])
    setBusy(false)
  }
  return (
    <div ref={box} className="grid scroll-m-4 gap-3 rounded-ui border border-accent p-4">
      <p className="flex items-center gap-2 font-semibold">
        <ShieldQuestion className="size-5 text-accent" /> {t('May I do this?')}
      </p>
      <ul className="grid gap-2 text-[0.9375rem]">
        {pending.map((question) => (
          <li key={question.callId}>
            {askText(question)}
            <InputView question={question} />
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

function InputView({ question }: { question: Pending }) {
  const { lines, more } = useAskLines(question)
  if (lines.length === 0) return null
  return (
    <>
      <dl className="mt-1 text-muted text-sm">
        {lines.map(([name, value]) => (
          <div key={name} className="flex gap-2">
            <dt>{name}:</dt>
            <dd className="min-w-0 break-words text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {more && (
        <button type="button" className="link mt-1 text-sm" onClick={more}>
          {t('Show everything')}
        </button>
      )}
    </>
  )
}

function ChatTools({ page }: { page?: boolean }) {
  const { data: chats } = useData('chat.list')
  const { chatId } = chatPanel.use()
  const run = useRun()
  const [dialog, confirm] = useConfirm()
  const show = (next: Partial<Panel>) => chatPanel.set(({ open }) => ({ open, ...next }))
  return (
    <>
      <IconButton
        label={t('New chat')}
        // Inside an article, the next question is most likely about it as well.
        onClick={() => show({ articleId: page ? undefined : readRoute().article })}
      >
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
            closeChat()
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

/** Whether the assistant is on the screen. It comes and goes together with the room that others make for it. */
export const isAsking = store(false)
chatPanel.subscribe(() => {
  if (chatPanel.get().open !== isAsking.get()) softly(() => isAsking.set(chatPanel.get().open))
})

/** Leaves the chat as it is, for whoever opens it again. */
export const closeChat = () => chatPanel.set((panel) => ({ ...panel, open: false }))

/** The assistant next to the article, so both stay visible. */
export function ChatPanel() {
  const open = isAsking.use()
  // On a phone it covers everything, so the back button and links close it. Beside a page it leaves both alone.
  const coversAll = isNarrow()
  useLayer(open && coversAll, closeChat)
  // Before the field in it takes the focus.
  useLayoutEffect(() => {
    if (!open) return
    const before = document.activeElement
    return () => {
      if (before instanceof HTMLElement) before.focus()
    }
  }, [open])
  if (!open) return null
  return (
    <aside
      aria-label={t('Assistant')}
      className="chat-panel"
      onClick={({ target }) => {
        if (coversAll && target instanceof Element && target.closest('a[href^="#"]')) closeChat()
      }}
      onKeyDown={(event) => {
        // A menu or a question above it closes first.
        if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
          event.stopPropagation()
          closeChat()
        }
      }}
    >
      <header className="pane-head">
        <h2 className="head flex-1 text-lg">{t('Assistant')}</h2>
        <ChatTools />
        <IconButton label={t('Close')} onClick={closeChat}>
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
