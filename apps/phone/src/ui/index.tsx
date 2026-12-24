import { messageOf } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import type { Colors } from '@flugpost/themes'
import type { MainThread, StandardProps } from '@lynx-js/types'
import { ChevronRight, type IconNode, X } from 'lucide'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { around, useColors } from '../look.ts'
import { usePlace } from '../router.ts'
import { Icon } from './icons.tsx'
import { photoId } from './measure.ts'

export { Icon } from './icons.tsx'

/** Scrolls until the element is on the screen, also above the keyboard. */
export const showOnScreen = (id: string) =>
  lynx
    .createSelectorQuery()
    .select(`#${id}`)
    .invoke({
      method: 'scrollIntoView',
      params: { scrollIntoViewOptions: { behavior: 'smooth', block: 'center' } },
    })
    .exec()

export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(' ')

function press(event: MainThread.TouchEvent) {
  'main thread'
  event.currentTarget.setStyleProperties({ opacity: '0.55' })
}
function release(event: MainThread.TouchEvent) {
  'main thread'
  event.currentTarget.setStyleProperties({ opacity: '1' })
}

/** What a scrolling view tells while it moves. */
export interface Scrolled {
  detail: { scrollTop: number; scrollHeight: number }
}

/** Anything that reacts to a tap. It answers the finger at once, before the app has done anything. */
export function Tap({
  onTap,
  onHold,
  label,
  role = 'button',
  chosen,
  disabled,
  children,
  ...rest
}: Omit<StandardProps, 'children'> & {
  onTap?: () => void
  onHold?: () => void
  /** What a screen reader says. Leave it out when the texts inside say it already. */
  label?: string
  role?: 'button' | 'link' | 'image' | 'none'
  chosen?: boolean
  disabled?: boolean
  children?: ReactNode
}) {
  return (
    <view
      {...rest}
      accessibility-element={true}
      accessibility-label={label}
      accessibility-traits={role}
      accessibility-value={chosen ? t('Selected') : undefined}
      main-thread:bindtouchstart={disabled ? undefined : press}
      main-thread:bindtouchend={release}
      main-thread:bindtouchcancel={release}
      bindtap={disabled ? undefined : onTap}
      bindlongpress={disabled ? undefined : onHold}
    >
      {children}
    </view>
  )
}

export function Button({
  children,
  icon,
  look = 'line',
  small,
  busy,
  disabled,
  onTap,
  className,
}: {
  children: string
  icon?: IconNode
  look?: 'solid' | 'line' | 'quiet' | 'danger'
  small?: boolean
  busy?: boolean
  disabled?: boolean
  onTap: () => void
  className?: string
}) {
  const color: keyof Colors =
    look === 'solid'
      ? 'onAccent'
      : look === 'danger'
        ? 'alert'
        : look === 'quiet'
          ? 'accent'
          : 'ink'
  return (
    <Tap
      onTap={onTap}
      disabled={disabled || busy}
      className={cx(
        'flex flex-row items-center justify-center rounded-ui border',
        small ? 'h-10 gap-1.5 px-3.5' : 'h-12 gap-2 px-5',
        look === 'solid' ? 'border-accent bg-accent' : '',
        look === 'line' ? 'border-edge' : '',
        look === 'danger' ? 'border-alert' : '',
        look === 'quiet' ? 'border-transparent' : '',
        disabled ? 'opacity-50' : '',
        className,
      )}
    >
      {busy ? (
        <Spinner color={color} size={16} />
      ) : (
        icon && <Icon icon={icon} color={color} size={small ? 16 : 18} />
      )}
      <text
        className={cx(
          'font-strong',
          small ? 'text-sm' : 'text-base',
          look === 'solid' ? 'text-on-accent' : '',
          look === 'line' ? 'text-ink' : '',
          look === 'danger' ? 'text-alert' : '',
          look === 'quiet' ? 'text-accent' : '',
        )}
      >
        {children}
      </text>
    </Tap>
  )
}

export const IconButton = ({
  icon,
  label,
  onTap,
  color = 'ink',
  filled,
  size = 21,
  children,
  className,
}: {
  icon: IconNode
  label: string
  onTap: () => void
  color?: keyof Colors
  filled?: boolean
  size?: number
  children?: ReactNode
  className?: string
}) => (
  <Tap
    onTap={onTap}
    label={label}
    className={cx('h-11 w-11 flex-shrink-0 items-center justify-center flex', className)}
  >
    <Icon icon={icon} color={color} filled={filled} size={size} />
    {children}
  </Tap>
)

export const Spinner = ({
  color = 'muted',
  size = 20,
}: {
  color?: keyof Colors
  size?: number
}) => (
  <view className="spin" style={{ width: `${size}px`, height: `${size}px` }}>
    <Icon icon={[['path', { d: 'M21 12a9 9 0 1 1-6.2-8.6' }]]} color={color} size={size} />
  </view>
)

export const Loading = () => (
  <view className="flex flex-col items-center py-16">
    <view className="late">
      <Spinner size={26} />
    </view>
  </view>
)

export const Problem = ({ error, retry }: { error: unknown; retry?: () => void }) => (
  <Empty title={t('This did not load')} text={messageOf(error)}>
    {retry && <Button onTap={retry}>{t('Try again')}</Button>}
  </Empty>
)

export const Empty = ({
  title,
  text,
  children,
}: {
  title: string
  text?: string
  children?: ReactNode
}) => (
  <view className="flex flex-col items-center gap-3 px-8 py-16">
    <text className="font-head text-center text-xl text-ink leading-head">{title}</text>
    {text ? <text className="text-center text-base text-muted leading-snug">{text}</text> : null}
    {children ? <view className="mt-2 flex flex-col items-center gap-3">{children}</view> : null}
  </view>
)

/** A photo that appears softly, and steps aside when its address is broken. */
export function Photo({
  src,
  of,
  className,
  style,
  instead,
  onReady,
}: {
  src: string | null | undefined
  /** The article it belongs to. When that opens, its photo moves up from here. */
  of?: string
  className?: string
  style?: StandardProps['style']
  /** What stands there when the photo cannot be loaded. Otherwise the place stays empty. */
  instead?: ReactNode
  /** The picture is there, or it is certain that it will not come. */
  onReady?: () => void
}) {
  const [broken, setBroken] = useState<string>()
  const { key } = usePlace()
  if (instead && (!src || broken === src)) return instead
  if (!src || broken === src) return <view className={cx('bg-soft', className)} style={style} />
  return (
    <image
      id={of && photoId(key, of)}
      src={src}
      mode="aspectFill"
      className={cx('bg-soft', className)}
      style={style}
      accessibility-element={false}
      bindload={onReady}
      binderror={() => {
        setBroken(src)
        onReady?.()
      }}
    />
  )
}

export const Switch = ({ on }: { on: boolean }) => (
  <view
    className={cx(
      'flex h-7 w-12 flex-shrink-0 flex-row items-center rounded-full border px-0.5 transition-colors',
      on ? 'border-accent bg-accent' : 'border-edge bg-soft',
    )}
  >
    <view
      className={cx('h-5 w-5 rounded-full transition-all', on ? 'bg-on-accent' : 'bg-muted')}
      style={{ transform: on ? 'translateX(20px)' : 'translateX(0px)' }}
    />
  </view>
)

/** A few choices beside each other. */
export function Segments<Value extends string | number | boolean>({
  value,
  options,
  onChange,
}: {
  value: Value
  options: [value: Value, label: string][]
  onChange: (value: Value) => void
}) {
  return (
    <view className="flex flex-row flex-wrap gap-2">
      {options.map(([option, label]) => (
        <Tap
          key={String(option)}
          onTap={() => onChange(option)}
          chosen={option === value}
          className={cx(
            'flex h-10 flex-row items-center rounded-ui border px-3.5',
            option === value ? 'border-accent bg-accent-soft' : 'border-edge',
          )}
        >
          <text
            className={cx('text-sm', option === value ? 'font-strong text-accent' : 'text-ink')}
          >
            {label}
          </text>
        </Tap>
      ))}
    </view>
  )
}

type FieldType = 'text' | 'number' | 'password' | 'email'

/** A field to type into. Lynx keeps the text itself, so a new value from outside is handed over by hand. */
export function Field({
  value,
  onChange,
  onDone,
  onLeave,
  label,
  hint,
  problem,
  placeholder,
  type = 'text',
  lines,
  done = 'done',
  autoFocus,
  onScene,
  look = 'border border-edge bg-raised text-ink rounded-ui px-3.5 text-base',
}: {
  value: string
  onChange: (value: string) => void
  onDone?: (value: string) => void
  onLeave?: () => void
  label?: string
  hint?: string
  /** What is wrong with the text. It takes the place of the hint. */
  problem?: string
  placeholder?: string
  type?: FieldType
  /** More than one line. */
  lines?: number
  done?: 'done' | 'search' | 'send' | 'next' | 'go'
  autoFocus?: boolean
  /** Stands on the picture of a theme, not on the page. */
  onScene?: boolean
  /** Classes in place of the usual frame. */
  look?: string
}) {
  const { muted, onSceneMuted } = useColors()
  const typed = useRef(value)
  const [first] = useState(value)
  const input = useRef<never>(null)
  const id = useRef(`field-${Math.random().toString(36).slice(2, 9)}`)
  useEffect(() => {
    if (value === typed.current) return
    typed.current = value
    lynx
      .createSelectorQuery()
      .select(`#${id.current}`)
      .invoke({ method: 'setValue', params: { value } })
      .exec()
  }, [value])
  useEffect(() => {
    if (!autoFocus) return
    const timer = setTimeout(() => {
      lynx.createSelectorQuery().select(`#${id.current}`).invoke({ method: 'focus' }).exec()
    }, 320)
    return () => clearTimeout(timer)
  }, [autoFocus])
  useEffect(() => {
    if (problem) showOnScreen(`${id.current}-problem`)
  }, [problem])
  const change = (event: { detail: { value: string } }) => {
    typed.current = event.detail.value
    onChange(event.detail.value)
  }
  const common = {
    id: id.current,
    ref: input,
    placeholder,
    // Without a color of its own, Android writes it in the light gray of its system.
    'placeholder-color': onScene ? onSceneMuted : muted,
    'accessibility-label': label ?? placeholder,
    'default-value': first,
    bindinput: change,
    bindblur: onLeave,
  }
  return (
    <view className="flex flex-col gap-1.5">
      {label ? <text className="font-strong text-ink text-sm">{label}</text> : null}
      {lines ? (
        <textarea
          {...common}
          className={cx('field py-3', look)}
          style={{ height: `${lines * 1.5 + 1.6}rem` }}
        />
      ) : (
        <input
          {...common}
          type={type}
          confirm-type={done}
          bindconfirm={(event) => {
            typed.current = event.detail.value
            onDone?.(event.detail.value)
          }}
          className={cx('field h-12', look)}
        />
      )}
      {problem || hint ? (
        <text
          id={`${id.current}-problem`}
          className={cx('text-sm leading-snug', problem ? 'text-alert' : 'text-muted')}
        >
          {problem || hint}
        </text>
      ) : null}
    </view>
  )
}

/** Lines that belong together, on settings pages and in sheets. */
export const Group = ({
  title,
  about,
  children,
}: {
  title?: string
  about?: string
  children?: ReactNode
}) => (
  <view className="flex flex-col px-5 pt-7">
    {title ? (
      <text className="font-head text-ink text-xl leading-head" accessibility-traits="header">
        {title}
      </text>
    ) : null}
    {about ? <text className="mt-1.5 text-base text-muted leading-snug">{about}</text> : null}
    <view className="mt-2 flex flex-col">{children}</view>
  </view>
)

/** One line that can be tapped: a name, maybe a value or a sign on the right. */
export const Line = ({
  title,
  about,
  value,
  icon,
  arrow,
  onTap,
  onHold,
  children,
}: {
  title: string
  about?: string
  value?: string
  icon?: IconNode
  arrow?: boolean
  onTap?: () => void
  onHold?: () => void
  children?: ReactNode
}) => (
  <Tap
    onTap={onTap}
    onHold={onHold}
    disabled={!onTap}
    role={onTap ? 'button' : 'none'}
    className="flex flex-row items-center gap-3 border-line border-b py-3"
  >
    {icon ? <Icon icon={icon} color="muted" /> : null}
    <view className="flex min-w-0 flex-1 flex-col gap-0.5">
      <text className="text-base text-ink leading-snug">{title}</text>
      {about ? <text className="text-muted text-sm leading-snug">{about}</text> : null}
    </view>
    {value ? (
      <text className="text-muted text-sm" text-maxline="1" style={{ maxWidth: '45%' }}>
        {value}
      </text>
    ) : null}
    {children}
    {arrow ? <Icon icon={ChevronRight} color="muted" size={18} /> : null}
  </Tap>
)

export const Toggle = ({
  title,
  about,
  on,
  onChange,
}: {
  title: string
  about?: string
  on: boolean
  onChange: (on: boolean) => void
}) => (
  <Line title={title} about={about} onTap={() => onChange(!on)}>
    <Switch on={on} />
  </Line>
)

/** Room at the lower edge, so that the last thing on a page is not under the bar of Android. */
export const Below = ({ extra = 0 }: { extra?: number }) => (
  <view style={{ height: `${around.use().insets.bottom + 24 + extra}px`, flexShrink: 0 }} />
)

export const CloseButton = ({ onTap }: { onTap: () => void }) => (
  <IconButton icon={X} label={t('Close')} onTap={onTap} />
)
