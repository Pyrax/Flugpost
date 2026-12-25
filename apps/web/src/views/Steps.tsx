import { type Step, stepText, useUndo } from '@flugpost/app/chat'
import { t } from '@flugpost/app/language'
import { Check, Undo2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { say } from '../app/wait.ts'
import { Button, cx } from '../ui/index.tsx'

const marks = {
  failed: <X aria-hidden className="mt-0.5 size-4 flex-none text-alert" />,
  undone: <Undo2 aria-hidden className="mt-0.5 size-4 flex-none" />,
  done: <Check aria-hidden className="mt-0.5 size-4 flex-none text-ai" />,
}

/** What the assistant did for an answer. What it changed can be taken back here, also much later. */
export function Steps({ chatId, steps }: { chatId?: string; steps: Step[] }) {
  const undo = useUndo()
  const [busy, setBusy] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  if (steps.length === 0) return null
  const ids = steps.flatMap((step) => step.undo ?? [])
  const takeBack = async (which: string[], place: HTMLElement | null) => {
    if (!chatId || busy) return
    setBusy(true)
    if (await undo(chatId, which)) {
      say(t('Undone'))
      // The button leaves. Whoever uses a keyboard or a screen reader goes on from here.
      place?.focus({ preventScroll: true })
    }
    setBusy(false)
  }
  return (
    <div className="grid justify-items-start gap-2 text-muted text-sm">
      <ul ref={list} tabIndex={-1} className="grid gap-1 outline-none">
        {steps.map((step, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: steps are only ever added
            key={index}
            tabIndex={-1}
            className={cx(
              'flex gap-2 outline-none',
              step.undo || step.undone ? 'items-center pointer-coarse:min-h-11' : 'items-start',
            )}
          >
            {marks[step.failed ? 'failed' : step.undone ? 'undone' : 'done']}
            <span className="min-w-0">{stepText(step)}</span>
            {step.undo && (
              <button
                type="button"
                className="link reach flex-none px-1.5 py-1"
                aria-label={t('Undo: {what}', { what: stepText(step) })}
                aria-disabled={busy}
                onClick={({ currentTarget }) =>
                  void takeBack([step.undo ?? ''], currentTarget.closest('li'))
                }
              >
                {t('Undo')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {ids.length > 1 && (
        <Button small busy={busy} onClick={() => void takeBack(ids, list.current)}>
          {t('Undo all')}
        </Button>
      )}
    </div>
  )
}
