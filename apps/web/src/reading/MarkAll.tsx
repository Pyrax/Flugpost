import { t } from '@flugpost/app/language'
import { useAges, useMarkAll } from '@flugpost/app/lists'
import { CheckCheck } from 'lucide-react'
import { useRef, useState } from 'react'
import { readRoute } from '../app/router.ts'
import { IconButton } from '../ui/index.tsx'
import { ActionList } from '../ui/menu.tsx'

type Input = Parameters<ReturnType<typeof useMarkAll>>[0]
type Choices = Awaited<ReturnType<ReturnType<typeof useAges>>>

/** Marks a list as read. When a lot of it is old, one can keep the newest articles. */
export function MarkAll({ input, disabled }: { input: Input; disabled: boolean }) {
  const button = useRef<HTMLSpanElement>(null)
  const agesOf = useAges()
  const markAll = useMarkAll()
  const [asked, setAsked] = useState<{ input: Input; choices: Choices }>()
  const latest = useRef(input)
  latest.current = input
  const isBusy = useRef(false)
  const start = async () => {
    if (isBusy.current) return
    isBusy.current = true
    const { article } = readRoute()
    const choices = await agesOf(input)
    isBusy.current = false
    // Someone who went on to another list does not mean this one any more.
    if (!choices || latest.current !== input) return
    if (choices.length === 0) void markAll(input)
    // An article that was opened in the meantime may cover the list, and nobody would see the question.
    else if (readRoute().article === article) setAsked({ input, choices })
  }
  return (
    <span ref={button} className="contents">
      <IconButton
        label={t('Mark all as read')}
        shortcut="Shift+A"
        disabled={disabled}
        data-mark-all
        onClick={() => void start()}
      >
        <CheckCheck className="size-[1.15rem]" />
      </IconButton>
      <ActionList
        label={t('Mark as read')}
        title={t('Mark as read')}
        items={(asked?.choices ?? []).map(({ olderThan, ...item }) => ({
          ...item,
          run: () => void (asked && markAll(asked.input, olderThan)),
        }))}
        open={Boolean(asked)}
        place={() => button.current?.firstElementChild?.getBoundingClientRect()}
        onClose={() => setAsked(undefined)}
      />
    </span>
  )
}
