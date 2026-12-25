import { askText, useAskLines } from '@flugpost/app/asking'
import { useAnswer } from '@flugpost/app/chat'
import { t } from '@flugpost/app/language'
import { useSettings } from '@flugpost/app/settings'
import type { Pending } from '@flugpost/core'
import { fieldsOf } from '@flugpost/core/fields'
import { ShieldQuestion } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { askToNotify } from '../app/notify.ts'
import { smooth } from '../app/platform.ts'
import { say } from '../app/wait.ts'
import { Button } from '../ui/index.tsx'

/** The assistant wants to change or delete something and waits for a yes. */
export function Confirm({ chatId, pending }: { chatId: string; pending: Pending[] }) {
  const answerWith = useAnswer()
  const { settings } = useSettings()
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // Nothing goes on without an answer to this, so it has to be seen or heard.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it appears
  useEffect(() => {
    void box.current?.scrollIntoView({ block: 'nearest', behavior: smooth() })
    say([t('May I do this?'), ...pending.map(askText)].join('\n'))
  }, [])
  const tellsMe = pending.some(({ name, input }) => {
    const { kind, notifications, digests } = fieldsOf(input)
    if (name === 'rules.save') return kind === 'alert'
    return fieldsOf(notifications).enabled === true || fieldsOf(digests).notify === true
  })
  const answer = async (yes: boolean) => {
    // Without the permission of the phone or the browser, nobody would ever hear of the alert or the news.
    if (yes && tellsMe && settings?.notifications.channels.includes('app')) void askToNotify()
    setBusy(true)
    await answerWith(chatId, yes ? pending.map(({ callId }) => callId) : [])
    setBusy(false)
  }
  return (
    <div ref={box} className="grid scroll-m-4 rounded-ui border border-accent bg-panel px-4 pt-4">
      <p className="flex items-center gap-2 font-semibold">
        <ShieldQuestion className="size-5 text-accent" /> {t('May I do this?')}
      </p>
      <ul className="grid gap-2 pt-3 text-[0.9375rem]">
        {pending.map((question) => (
          <li key={question.callId}>
            {askText(question)}
            <InputView question={question} />
          </li>
        ))}
      </ul>
      {/* They stay in sight while a long question scrolls behind them. */}
      <div className="-bottom-4 sticky grid grid-cols-2 gap-2 bg-panel pt-3 pb-4 md:flex">
        <Button
          look="solid"
          className="!min-h-11"
          disabled={busy}
          onClick={() => void answer(true)}
        >
          {t('Yes, do it')}
        </Button>
        <Button className="!min-h-11" disabled={busy} onClick={() => void answer(false)}>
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
