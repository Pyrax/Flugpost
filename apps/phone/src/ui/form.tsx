import { t } from '@flugpost/app/language'
import { Plus, X } from 'lucide'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { usePlace } from '../router.ts'
import { Header } from './header.tsx'
import { Below, cx, Field, Icon, IconButton, Line, Tap } from './index.tsx'
import { closeSheet, openSheet } from './sheet.tsx'
import { pageToTop, useWayUp } from './top.ts'

/** A screen with a title and everything else below it. */
export const Page = ({
  title,
  actions,
  children,
}: {
  title: string
  actions?: ReactNode
  children?: ReactNode
}) => {
  const id = `page-${usePlace().key}`
  useWayUp(useCallback(() => pageToTop(id), [id]))
  return (
    <view className="flex h-full flex-col bg-panel">
      <Header title={title}>{actions}</Header>
      <scroll-view id={id} className="min-h-0 flex-1" scroll-orientation="vertical">
        {children}
        <Below />
      </scroll-view>
    </view>
  )
}

/** A line with the current choice. The others come up from the lower edge. */
export const Choice = <Value extends string | number>({
  title,
  about,
  value,
  options,
  onChange,
}: {
  title: string
  about?: string
  value: Value
  options: [value: Value, label: string][]
  onChange: (value: Value) => void
}) => (
  <Line
    title={title}
    about={about}
    value={options.find(([option]) => option === value)?.[1] ?? String(value)}
    onTap={() =>
      openSheet({
        title,
        items: options.map(([option, label]) => ({
          label,
          checked: option === value,
          run() {
            closeSheet()
            onChange(option)
          },
        })),
      })
    }
  />
)

type FieldProps = Parameters<typeof Field>[0]

/** A field for a setting. It is saved when someone leaves it, also by leaving the whole screen. */
export function SavedField({
  value,
  onSave,
  ...rest
}: Omit<FieldProps, 'onChange' | 'onDone' | 'onLeave'> & { onSave: (value: string) => void }) {
  const [text, setText] = useState(value)
  const latest = useRef({ value, text, onSave })
  latest.current = { value, text, onSave }
  const save = () => {
    const { value, text, onSave } = latest.current
    if (text !== value) onSave(text)
  }
  // A new value from elsewhere replaces the text.
  useEffect(() => setText(value), [value])
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the screen closes
  useEffect(() => save, [])
  return <Field {...rest} value={text} onChange={setText} onDone={save} onLeave={save} />
}

/** A list of short words, such as topics or tags. */
export function Words({
  label,
  hint,
  value,
  placeholder,
  onChange,
}: {
  label: string
  hint?: string
  value: string[]
  placeholder?: string
  onChange: (next: string[]) => void
}) {
  const [text, setText] = useState('')
  const add = () => {
    const words = text
      .split(',')
      .map((word) => word.trim())
      .filter((word) => word && !value.includes(word))
    if (words.length > 0) onChange([...value, ...words])
    setText('')
  }
  return (
    <view className="flex flex-col gap-2.5 py-3">
      <text className="font-strong text-ink text-sm">{label}</text>
      {value.length > 0 ? (
        <view className="flex flex-row flex-wrap gap-2">
          {value.map((word) => (
            <Tap
              key={word}
              label={t('Remove {name}', { name: word })}
              onTap={() => onChange(value.filter((entry) => entry !== word))}
              className="flex h-10 flex-row items-center gap-2 rounded-ui bg-soft pr-2.5 pl-3.5"
            >
              <text className="text-ink text-sm">{word}</text>
              <Icon icon={X} color="muted" size={15} />
            </Tap>
          ))}
        </view>
      ) : null}
      <view className="flex flex-row items-center">
        <view className="min-w-0 flex-1">
          <Field
            value={text}
            onChange={setText}
            onDone={add}
            onLeave={add}
            placeholder={placeholder}
          />
        </view>
        <IconButton icon={Plus} label={t('Add')} onTap={add} />
      </view>
      {hint ? <text className="text-muted text-sm leading-snug">{hint}</text> : null}
    </view>
  )
}

const two = (value: number) => String(value).padStart(2, '0')

function Clock({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [now, setNow] = useState(value)
  const [hour = '08', minute = '00'] = now.split(':')
  const pick = (next: string) => {
    setNow(next)
    onChange(next)
  }
  const cell = (text: string, on: boolean, run: () => void, width: string) => (
    <view key={text} style={{ width }} className="p-1">
      <Tap
        onTap={run}
        chosen={on}
        className={cx(
          'flex h-11 items-center justify-center rounded-ui',
          on ? 'bg-accent' : 'bg-soft',
        )}
      >
        <text className={cx('text-base', on ? 'font-strong text-on-accent' : 'text-ink')}>
          {text}
        </text>
      </Tap>
    </view>
  )
  return (
    <view className="flex flex-col gap-3 px-4 pb-2">
      <view className="flex flex-row flex-wrap">
        {Array.from({ length: 24 }, (_, index) => two(index)).map((name) =>
          cell(name, name === hour, () => pick(`${name}:${minute}`), '16.66%'),
        )}
      </view>
      <view className="flex flex-row border-line border-t pt-3">
        {['00', '15', '30', '45'].map((name) =>
          cell(`:${name}`, name === minute, () => pick(`${hour}:${name}`), '25%'),
        )}
      </view>
    </view>
  )
}

/** A time of the day, chosen with two taps. */
export const TimeChoice = ({
  title,
  value,
  onChange,
}: {
  title: string
  value: string
  onChange: (value: string) => void
}) => (
  <Line
    title={title}
    value={value}
    onTap={() => openSheet({ title, body: <Clock value={value} onChange={onChange} /> })}
  />
)
