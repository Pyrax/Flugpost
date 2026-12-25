import {
  chatPanel,
  closeChat,
  type Panel,
  type Step,
  starters,
  stepText,
  type Turn,
  useChat,
  useSend,
} from '@flugpost/app/chat'
import { guessLanguage, langOf } from '@flugpost/app/content'
import { useData, useRun } from '@flugpost/app/data'
import { language, shortTime, t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { useWriting } from '@flugpost/app/writing'
import { type Article, fromMarkdown, toText } from '@flugpost/core'
import { ArrowUp, Check, History, Maximize2, Plus, Square, Trash2, X } from 'lucide-react'
import { type ReactNode, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Careful, Confirm } from '../app/parts.tsx'
import { isTouch, smooth, useNarrow, useSingle } from '../app/platform.ts'
import { navigate, pathOf, readRoute, useLayer, useRoute } from '../app/router.ts'
import { drawn, say } from '../app/wait.ts'
import { AiText } from '../reading/Content.tsx'
import { isPrivate, PrivateEmail } from '../reading/Email.tsx'
import { Button, cx, IconButton, Spinner, useConfirm } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { Remark } from '../ui/Remark.tsx'

/** What someone has typed. It stays when they close the assistant, or go to the settings after an error. */
const draft = store('')

/** A mistake in one chat leaves the others and the rest of the app alone. */
const Chat = ({ page }: { page?: boolean }) => (
  <Careful place={`chat ${chatPanel.use().chatId}`}>
    <Talk page={page} />
  </Careful>
)

function Talk({ page }: { page?: boolean }) {
  const { send: waiting, open } = chatPanel.use()
  const { chatId, about, turns, isLoading, isBusy, unanswered } = useChat()
  const { data: ai } = useData('ai.state')
  const { data: article } = useData(
    'articles.get',
    { id: about ?? '' },
    { enabled: Boolean(about) },
  )
  const send = useSend()
  const run = useRun()
  const text = draft.use()
  const talk = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const ready = Boolean(ai?.ready.chat)
  /** The chat that has got an answer since it was opened. A new one has no name at first. */
  const busyIn = useRef<string>(undefined)
  if (isBusy) busyIn.current = chatId ?? 'new'
  else if (busyIn.current !== chatId) busyIn.current = undefined
  const hasNews = busyIn.current !== undefined

  const submit = async (value: string) => {
    const question = value.trim()
    if (!question || isBusy) return
    if (value === text) draft.set('')
    // The keyboard of a phone would cover the answer.
    if (isTouch()) field.current?.blur()
    // What was typed in the meantime stays below it.
    if (!(await send(question)))
      draft.set((now) => (now.trim() ? `${question}\n\n${now}` : question))
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: what the app asks for someone is sent once
  useEffect(() => {
    if (!waiting || !ready || isBusy) return
    chatPanel.set((panel) => ({ ...panel, send: undefined }))
    void submit(waiting)
  }, [waiting, ready, isBusy])

  // A chat opens at its end, and the examples of a new one at their beginning. A new question moves to the top, and its answer then grows below without moving anything.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only another chat or a new question scrolls
  useLayoutEffect(() => {
    const isNew = isBusy && turns.length > 1
    const top = turns.length && talk.current?.scrollHeight
    talk.current?.scrollTo({ top, behavior: isNew ? smooth() : 'instant' })
  }, [chatId, turns.length])

  // biome-ignore lint/correctness/useExhaustiveDependencies: someone has asked for the assistant
  useEffect(() => {
    if (!isTouch()) field.current?.focus()
  }, [about, open])

  // Whoever has a keyboard writes on, also after a button took the focus with it. Someone who types or reads elsewhere in
  // the meantime, or has selected a part of the answer, stays there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new chat, question and answer to one
  useEffect(() => {
    const now = document.activeElement
    const place = field.current?.closest('.chat-panel, .page-fill')
    // The page around the field has the focus when nothing in it does.
    const isHere = place?.contains(now) || now?.contains(field.current)
    if (!isTouch() && isHere && getSelection()?.isCollapsed !== false) field.current?.focus()
  }, [chatId, turns.length, ready, isBusy])

  const isOff = Boolean(ai) && !ready
  if (isOff && turns.length === 0) return <WithoutAi />
  return (
    <div className={cx('flex min-h-0 flex-1 flex-col', page && 'mx-auto w-full max-w-3xl')}>
      <div ref={talk} className="talk min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        {article && <About article={article} />}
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
          <TurnView key={index} turn={turn} isNew={hasNews && index === turns.length - 1}>
            {unanswered && index === turns.length - 1 && (
              <Remark role="status" label={t('Ask again')} run={() => void submit(unanswered)}>
                {t('This question has no answer.')}
              </Remark>
            )}
          </TurnView>
        ))}
      </div>
      {/* Earlier chats can still be read when their AI is gone. */}
      {isOff && (
        <div className="flex-none border-line border-t px-5 py-3">
          <ConnectAi />
        </div>
      )}
      <form
        hidden={isOff}
        className="flex-none border-line border-t px-5 py-3"
        onSubmit={(event) => {
          event.preventDefault()
          void submit(text)
        }}
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={field}
            aria-label={t('Your question')}
            dir="auto"
            placeholder={t('Ask or tell me what to change')}
            className="input !min-h-10 resize-none placeholder:truncate"
            rows={1}
            value={text}
            onChange={(event) => draft.set(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void submit(text)
              }
              turnPage(event, talk.current)
            }}
          />
          {isBusy && chatId ? (
            <Button
              look="solid"
              aria-label={t('Stop')}
              title={t('Stop')}
              className="!px-2.5"
              // The second half of a double click on Send does not mean this.
              onClick={({ detail }) => detail < 2 && void run('chat.stop', { chatId })}
            >
              <Square className="size-5 scale-75 fill-current" />
            </Button>
          ) : (
            <Button
              look="solid"
              type="submit"
              aria-label={t('Send')}
              title={t('Send')}
              disabled={!text.trim() || isBusy}
              className="!px-2.5"
            >
              <ArrowUp className="size-5" />
            </Button>
          )}
        </div>
      </form>
    </div>
  )
}

/** Page Up and Page Down move the answers. The focus stays in the field, because plain text could not take it. */
function turnPage(event: React.KeyboardEvent, talk: HTMLElement | null): void {
  const pages = { PageUp: -0.85, PageDown: 0.85 }[event.key]
  if (!pages || !talk || event.ctrlKey || event.shiftKey) return
  event.preventDefault()
  talk.scrollBy({ top: pages * talk.clientHeight, behavior: smooth() })
}

function ConnectAi() {
  const button = useRef<HTMLButtonElement>(null)
  // Without an AI, there is no field that could take the focus. This looks before the field goes, because whoever is busy
  // beside the assistant when the AI goes away stays there.
  const [isHere] = useState(() => {
    const place = document.querySelector('.chat-panel, .page-fill')
    return !place || place.contains(document.activeElement)
  })
  useEffect(() => {
    if (!isTouch() && isHere) button.current?.focus()
  }, [isHere])
  return (
    <Button
      ref={button}
      look="solid"
      className="justify-self-start"
      onClick={() => {
        chatPanel.set({ open: false })
        navigate({ view: 'settings', id: 'ai' })
      }}
    >
      {t('Connect an AI')}
    </Button>
  )
}

/** Leads to the article that the chat is about. From a list, the same one may be open already. */
function About({ article }: { article: Article }) {
  const route = useRoute()
  const list = route.article === article.id ? route : ({ view: 'home' } as const)
  return (
    <a
      href={pathOf({ ...list, article: article.id })}
      className="mb-5 block rounded-ui border border-line px-4 py-3 text-sm leading-snug hover:bg-raised"
      lang={langOf(article, 'title')}
    >
      <span className="block text-muted" lang={language}>
        {t('About')}
      </span>
      <span className="outside wrap-anywhere block font-semibold" dir="auto">
        {article.title}
      </span>
    </a>
  )
}

const WithoutAi = () => (
  <div className="grid gap-4 px-5 py-4">
    <p className="head text-xl">{t('Connect an AI to use the assistant')}</p>
    <p className="text-muted leading-relaxed">
      {t(
        'It answers questions about your articles, compares outlets, and can set up feeds, folders, alerts and settings for you. It asks before every change. There are free ways to connect one.',
      )}
    </p>
    <ConnectAi />
  </div>
)

const TurnView = ({
  turn: { question, answers },
  isNew,
  children,
}: {
  turn: Turn
  isNew: boolean
  children?: ReactNode
}) => (
  <section className="turn">
    <p
      className="max-w-[85%] justify-self-end wrap-anywhere whitespace-pre-wrap rounded-ui bg-raised px-4 py-2.5 leading-relaxed"
      dir="auto"
    >
      {question}
    </p>
    {answers.map((answer) => (
      <Answer key={answer.id} {...answer} isNew={isNew} />
    ))}
    {children}
  </section>
)

/**
 * Reads an answer aloud once, when all of it is there. A region that is live would do that with every word: browsers only
 * ask whether the whole region is busy, and not a part of it.
 */
function useSaying({ id, text, steps, isCut, ...now }: Turn['answers'][number], isNew: boolean) {
  const [isMine] = useState(isNew)
  const isWriting = Boolean(now.isWriting)
  // biome-ignore lint/correctness/useExhaustiveDependencies: what was read aloud is not read again
  useEffect(() => {
    if (!isMine) return
    if (!isWriting) say(toText(fromMarkdown(text)), guessLanguage(text))
    else if (!id) say(t('Thinking'))
  }, [isMine, isWriting])
  // They come with the stored answer, a moment later.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the same as above
  useEffect(() => {
    if (!isMine || isWriting) return
    if (isCut) say(t('This answer is not complete.'))
    if (steps.length) say(steps.map(stepText).join('\n'))
  }, [isMine, isWriting, isCut, steps.length])
}

function Answer({ isNew, ...answer }: Turn['answers'][number] & { isNew: boolean }) {
  const { text, steps, pending, isCut, isWriting = false } = answer
  const { chatId } = chatPanel.use()
  const shown = useWriting(text, isWriting)
  const isWhole = shown === text
  useSaying(answer, isNew)
  return (
    <div className="grid grid-cols-1 gap-3">
      {shown ? (
        <AiText text={shown} small />
      ) : (
        isWriting && (
          <span className="flex items-center gap-2 text-muted">
            <Spinner /> {t('Thinking')}
          </span>
        )
      )}
      {isWhole && isCut && (
        <p className="text-muted text-sm">{t('This answer is not complete.')}</p>
      )}
      {isWhole && <Steps steps={steps} />}
      {isWhole && pending && chatId && (
        <Suspense>
          <Confirm chatId={chatId} pending={pending} />
        </Suspense>
      )}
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

function ChatTools({ page }: { page?: boolean }) {
  const { data: chats } = useData('chat.list')
  const { chatId } = chatPanel.use()
  const run = useRun()
  const [dialog, confirm] = useConfirm()
  // A slow phone would take a while to draw years of them.
  const [shown, setShown] = useState(20)
  const show = (next: Partial<Panel>) => chatPanel.set(({ open }) => ({ open, ...next }))
  return (
    <>
      {/* It comes and goes, so the ones beside it stay where they are. */}
      {chatId && (
        <IconButton
          label={t('Delete this chat')}
          onClick={async () => {
            const question = {
              title: t('Delete this chat?'),
              text: t('This cannot be undone.'),
              action: t('Delete'),
            }
            if (!(await confirm(question))) return
            await run('chat.remove', { id: chatId })
            show({})
          }}
        >
          <Trash2 className="size-[1.1rem]" />
        </IconButton>
      )}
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
            ? [
                ...chats.slice(0, shown).map((chat) => ({
                  id: chat.id,
                  label: chat.title,
                  hint: shortTime(chat.updatedAt),
                  checked: chat.id === chatId,
                  run: () => show({ chatId: chat.id, articleId: chat.articleId ?? undefined }),
                })),
                chats.length > shown && {
                  label: t('Older chats'),
                  stays: true,
                  run: () => setShown(shown + 100),
                },
              ]
            : [{ heading: t('No earlier chats') }]
        }
      />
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

/** The assistant next to the article, so both stay visible. */
export function ChatPanel() {
  const title = useRef<HTMLHeadingElement>(null)
  // On a phone it covers everything, so the back button and links close it. Beside a page it leaves both alone, but on a
  // phone that lies on its side, the back button still closes what was opened last.
  const coversAll = useNarrow()
  useLayer(useSingle(), closeChat, !coversAll)
  // Before the field in it takes the focus. On a phone it does not, because of the keyboard.
  const before = useRef<Element>(null)
  useLayoutEffect(() => {
    before.current ??= document.activeElement
    if (isTouch()) title.current?.focus({ preventScroll: true })
    return () => {
      // On a phone the page is still hidden behind the assistant. A focus in there now would leave it hidden for good.
      void drawn().then(() => {
        const isGone = !document.querySelector('.chat-panel')
        // The page that it opens has the focus already.
        const isLost = document.activeElement === document.body
        if (isGone && isLost && before.current instanceof HTMLElement) before.current.focus()
      })
    }
  }, [])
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
        <h2 ref={title} tabIndex={-1} className="head flex-1 text-lg outline-none">
          {t('Assistant')}
        </h2>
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
