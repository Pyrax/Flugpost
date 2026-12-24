import {
  askText,
  chatPanel,
  live,
  type Panel,
  starters,
  stepText,
  useAnswer,
  useAskLines,
  useSend,
} from '@flugpost/app/chat'
import { useData, useRun } from '@flugpost/app/data'
import { shortTime, t } from '@flugpost/app/language'
import type { Pending } from '@flugpost/core'
import { ArrowUp, Check, History, Plus, ShieldQuestion, Trash2, X } from 'lucide'
import { useEffect, useState } from 'react'
import { around } from '../look.ts'
import { AiText } from '../reading/Content.tsx'
import { navigate } from '../router.ts'
import { Header } from '../ui/header.tsx'
import { Button, Empty, Field, Icon, IconButton, Spinner, Tap } from '../ui/index.tsx'
import { ask, closeSheet, openSheet } from '../ui/sheet.tsx'

const show = (next: Partial<Panel>) =>
  chatPanel.set({ open: false, chatId: undefined, articleId: undefined, ...next })

export function Chat() {
  const { data: ai } = useData('ai.state')
  return (
    <view className="flex h-full flex-col bg-panel">
      <Header title={t('Assistant')}>
        <Tools />
      </Header>
      {ai && !ai.ready.chat ? (
        <Empty
          title={t('Connect an AI to use the assistant')}
          text={t(
            'It answers questions about your articles, compares outlets, and can set up feeds, alerts and settings for you. There are free ways to connect one.',
          )}
        >
          <Button look="solid" onTap={() => navigate({ view: 'settings', id: 'ai' })}>
            {t('Connect an AI')}
          </Button>
        </Empty>
      ) : ai ? (
        <Talk />
      ) : null}
    </view>
  )
}

function Talk() {
  const { chatId, articleId, send: waiting } = chatPanel.use()
  const writing = live.use()
  const { insets } = around.use()
  const { data: chat } = useData('chat.get', { id: chatId ?? '' }, { enabled: Boolean(chatId) })
  const about = chat?.articleId ?? articleId
  const { data: article } = useData(
    'articles.get',
    { id: about ?? '' },
    { enabled: Boolean(about) },
  )
  const send = useSend()
  const [text, setText] = useState('')
  const messages = chatId ? (chat?.messages ?? []) : []

  // biome-ignore lint/correctness/useExhaustiveDependencies: a question from another screen, sent once
  useEffect(() => {
    if (!waiting) return
    chatPanel.set((panel) => ({ ...panel, send: undefined }))
    void send(waiting)
  }, [waiting])

  // Every new part moves into view.
  const length = `${messages.length} ${writing?.text.length ?? 0} ${writing?.question ?? ''}`
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each new part
  useEffect(() => {
    if (messages.length === 0 && !writing) return
    const timer = setTimeout(() => {
      lynx
        .createSelectorQuery()
        .select('#talk')
        .invoke({ method: 'scrollTo', params: { offset: 999_999, smooth: true } })
        .exec()
    }, 60)
    return () => clearTimeout(timer)
  }, [length])

  const submit = async (value: string) => {
    const question = value.trim()
    if (!question || writing) return
    setText('')
    if (!(await send(question))) setText(value)
  }

  // The question is already stored while the answer is still being written. It should not appear twice.
  const lastUser = messages.filter(({ role }) => role === 'user').at(-1)
  const showQuestion = writing?.question && lastUser?.text !== writing.question
  const canSend = Boolean(text.trim()) && !writing

  return (
    <>
      <scroll-view id="talk" className="min-h-0 flex-1" scroll-orientation="vertical">
        <view className="flex flex-col gap-6 px-5 py-5">
          {article ? (
            <Tap
              role="link"
              onTap={() => navigate({ view: 'home', article: article.id })}
              className="flex flex-col gap-1 rounded-ui border border-line px-4 py-3"
            >
              <text className="text-muted text-sm">{t('About')}</text>
              <text className="font-strong text-base text-ink leading-snug" text-maxline="3">
                {article.title}
              </text>
            </Tap>
          ) : null}
          {messages.length === 0 && !writing ? (
            <view className="flex flex-col gap-2.5">
              <text className="mb-1.5 font-head text-2xl text-ink leading-head">
                {article ? t('Ask about this article') : t('What do you want to know?')}
              </text>
              {starters(Boolean(article)).map((question) => (
                <Tap
                  key={question}
                  onTap={() => void submit(question)}
                  className="rounded-ui border border-edge px-4 py-3"
                >
                  <text className="text-base text-ink leading-snug">{question}</text>
                </Tap>
              ))}
            </view>
          ) : null}
          {messages.map((message) =>
            message.role === 'user' ? (
              <Question key={message.id} text={message.text} />
            ) : (
              <view key={message.id} className="flex flex-col gap-3">
                <Steps steps={message.steps} />
                {message.text ? <AiText text={message.text} small /> : null}
                {message.pending && chatId ? (
                  <Confirm chatId={chatId} pending={message.pending} />
                ) : null}
              </view>
            ),
          )}
          {showQuestion ? <Question text={writing.question ?? ''} /> : null}
          {writing ? (
            writing.text ? (
              <AiText text={writing.text} small />
            ) : (
              <view className="flex flex-row items-center gap-3">
                <Spinner color="ai" />
                <text className="text-base text-muted">{t('Thinking')}</text>
              </view>
            )
          ) : null}
        </view>
      </scroll-view>
      <view
        className="flex flex-row items-end gap-2 border-line border-t px-3 pt-3"
        style={{ paddingBottom: `${insets.bottom + 12}px` }}
      >
        <view className="min-w-0 flex-1">
          <Field
            value={text}
            onChange={setText}
            onDone={(value) => void submit(value)}
            placeholder={t('Ask or tell me what to change')}
            done="send"
          />
        </view>
        <Tap
          label={t('Send')}
          disabled={!canSend}
          onTap={() => void submit(text)}
          className={`flex h-12 w-12 items-center justify-center rounded-ui ${canSend ? 'bg-accent' : 'bg-soft'}`}
        >
          <Icon icon={ArrowUp} color={canSend ? 'onAccent' : 'muted'} />
        </Tap>
      </view>
    </>
  )
}

function Tools() {
  const { data: chats } = useData('chat.list')
  const { chatId } = chatPanel.use()
  const run = useRun()
  const openEarlier = () =>
    openSheet({
      title: t('Earlier chats'),
      items: chats?.length
        ? chats.slice(0, 30).map((chat) => ({
            label: chat.title,
            about: shortTime(chat.updatedAt),
            checked: chat.id === chatId,
            run() {
              closeSheet()
              show({ chatId: chat.id, articleId: chat.articleId ?? undefined })
            },
          }))
        : [{ heading: t('No earlier chats') }],
    })
  const remove = () =>
    ask(t('Delete this chat?'), t('It cannot be brought back.'), {
      label: t('Delete'),
      danger: true,
      async run() {
        if (chatId) await run('chat.remove', { id: chatId })
        show({})
      },
    })
  return (
    <>
      {chatId ? (
        <IconButton
          icon={Trash2}
          color="onScene"
          size={19}
          label={t('Delete this chat')}
          onTap={remove}
        />
      ) : null}
      <IconButton icon={History} color="onScene" label={t('Earlier chats')} onTap={openEarlier} />
      <IconButton icon={Plus} color="onScene" label={t('New chat')} onTap={() => show({})} />
    </>
  )
}

const Question = ({ text }: { text: string }) => (
  <view className="flex flex-row justify-end">
    <view className="rounded-lg bg-soft px-4 py-3" style={{ maxWidth: '86%' }}>
      <text className="text-base text-ink leading-normal">{text}</text>
    </view>
  </view>
)

function Steps({ steps }: { steps: { name: string; summary: string; failed?: boolean }[] }) {
  if (steps.length === 0) return null
  return (
    <view className="flex flex-col gap-1.5">
      {steps.map((step, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: steps are only ever added
        <view key={index} className="flex flex-row items-start gap-2.5">
          <view style={{ paddingTop: '2px' }}>
            <Icon icon={step.failed ? X : Check} color={step.failed ? 'alert' : 'ai'} size={16} />
          </view>
          <text
            className="min-w-0 flex-1 text-muted text-sm leading-snug"
            accessibility-label={step.failed ? `${t('Failed')}: ${stepText(step)}` : stepText(step)}
          >
            {stepText(step)}
          </text>
        </view>
      ))}
    </view>
  )
}

/** The assistant wants to change or delete something and waits for a yes. */
function Confirm({ chatId, pending }: { chatId: string; pending: Pending[] }) {
  const say = useAnswer()
  const [busy, setBusy] = useState(false)
  const answer = async (yes: boolean) => {
    setBusy(true)
    await say(chatId, yes ? pending.map(({ callId }) => callId) : [])
    setBusy(false)
  }
  return (
    <view className="flex flex-col gap-3.5 rounded-ui border border-accent p-4">
      <view className="flex flex-row items-center gap-2.5">
        <Icon icon={ShieldQuestion} color="accent" />
        <text className="font-strong text-base text-ink">{t('May I do this?')}</text>
      </view>
      {pending.map((question) => (
        <view key={question.callId} className="flex flex-col gap-1">
          <text className="text-base text-ink leading-snug">{askText(question)}</text>
          <Lines question={question} />
        </view>
      ))}
      <view className="flex flex-row gap-3">
        <Button look="solid" small disabled={busy} onTap={() => void answer(true)}>
          {t('Yes, do it')}
        </Button>
        <Button small disabled={busy} onTap={() => void answer(false)}>
          {t('No')}
        </Button>
      </view>
    </view>
  )
}

function Lines({ question }: { question: Pending }) {
  const { lines, more } = useAskLines(question)
  return (
    <>
      {lines.map(([name, value]) => (
        <text key={name} className="text-muted text-sm leading-snug">
          {`${name}: `}
          <text className="text-ink">{value}</text>
        </text>
      ))}
      {more ? (
        <view className="flex flex-row pt-1">
          <Button small onTap={more}>
            {t('Show everything')}
          </Button>
        </view>
      ) : null}
    </>
  )
}
