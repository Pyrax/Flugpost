import { messageOf } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import { Check, ChevronDown, LoaderCircle, X } from 'lucide-react'
import {
  type ButtonHTMLAttributes,
  type ComponentProps,
  type InputHTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { platform } from '../app/platform.ts'
import { useLayer } from '../app/router.ts'

export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(' ')

type ButtonProps = ComponentProps<'button'> & {
  look?: 'solid' | 'line' | 'quiet' | 'danger'
  small?: boolean
  busy?: boolean
}

export function Button({ look = 'line', small, busy, className, children, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      aria-busy={busy || undefined}
      disabled={busy || props.disabled}
      {...props}
      className={cx('button', `button-${look}`, small && 'button-small', className)}
    >
      {busy && <Spinner />}
      {children}
    </button>
  )
}

/** A button that shows only an icon. The label is read aloud and appears as a tooltip. */
export function IconButton({
  label,
  shortcut,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; shortcut?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      {...props}
      className={cx('icon-button', className)}
    >
      {children}
    </button>
  )
}

export const Spinner = ({ className }: { className?: string }) => (
  <LoaderCircle aria-hidden className={cx('size-[1.1em] animate-spin', className)} />
)

export function Loading({ label = t('Loading') }: { label?: string }) {
  return (
    <div role="status" className="loading">
      <Spinner />
      <span>{label}</span>
    </div>
  )
}

export function Empty({
  title,
  children,
  action,
}: {
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="empty">
      <h2 className="head text-xl">{title}</h2>
      {children && <p className="max-w-[44ch] text-muted">{children}</p>}
      {action && <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  )
}

export function Problem({ error, retry }: { error: Error; retry?: () => void }) {
  return (
    <Empty
      title={t('This did not load')}
      action={
        retry && (
          <Button look="solid" onClick={retry}>
            {t('Try again')}
          </Button>
        )
      }
    >
      {error.message}
    </Empty>
  )
}

export interface MenuItem {
  label: string
  hint?: string
  icon?: ReactNode
  checked?: boolean
  danger?: boolean
  disabled?: boolean
  run: () => void
}
export type MenuEntry = MenuItem | 'line' | { heading: string } | false | undefined

/** A list of actions that opens below its button. Arrow keys move, Escape closes. */
export function Menu({
  label,
  trigger,
  className,
  items,
  align = 'end',
}: {
  label: string
  trigger: ReactNode
  className?: string
  items: MenuEntry[] | (() => MenuEntry[])
  align?: 'start' | 'end'
}) {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const entries = open ? (typeof items === 'function' ? items() : items) : []

  useEffect(() => {
    const menu = list.current
    if (!open || !menu || !button.current) return
    const from = button.current.getBoundingClientRect()
    const { width, height } = menu.getBoundingClientRect()
    const left = align === 'end' ? from.right - width : from.left
    const top =
      from.bottom + height + 8 > innerHeight && from.top > height
        ? from.top - height - 6
        : from.bottom + 6
    // Nothing lies below the bars of a phone, where a finger would hit those instead.
    menu.style.left = `max(8px + var(--inset-left), min(${left}px, 100vw - var(--inset-right) - ${width + 8}px))`
    menu.style.top = `max(8px + var(--inset-top), min(${top}px, 100dvh - var(--inset-bottom) - ${height + 8}px))`
    menu.querySelector<HTMLElement>('button:not(:disabled)')?.focus()
  }, [open, align])

  const move = (event: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const buttons = [
      ...(list.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []),
    ]
    const at = buttons.indexOf(document.activeElement as HTMLElement)
    buttons[(at + step + buttons.length) % buttons.length]?.focus()
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        popoverTarget={id}
        className={cx(className ?? 'icon-button')}
      >
        {trigger}
      </button>
      <div
        id={id}
        ref={list}
        popover="auto"
        role="menu"
        aria-label={label}
        className="menu"
        onToggle={(event) => setOpen(event.newState === 'open')}
        onKeyDown={move}
      >
        {entries.map((item, index) => {
          if (!item) return null
          const key =
            typeof item === 'object' ? ('heading' in item ? item.heading : item.label) : index
          if (item === 'line') return <hr key={key} className="my-1.5 border-line" />
          if ('heading' in item)
            return (
              <div key={key} className="px-3 pt-2 pb-1 text-muted text-xs">
                {item.heading}
              </div>
            )
          return (
            <button
              key={key}
              type="button"
              {...(item.checked === undefined
                ? { role: 'menuitem' }
                : { role: 'menuitemcheckbox', 'aria-checked': item.checked })}
              disabled={item.disabled}
              className={cx('menu-item', item.danger && 'text-alert')}
              onClick={() => {
                list.current?.hidePopover()
                item.run()
              }}
            >
              {item.icon !== undefined && <span className="menu-icon">{item.icon}</span>}
              <span className="min-w-0 flex-1">
                {item.label}
                {item.hint && <span className="block text-muted text-xs">{item.hint}</span>}
              </span>
              {item.checked && <Check aria-hidden className="size-4" />}
            </button>
          )
        })}
      </div>
    </>
  )
}

export function Dialog({
  title,
  open,
  onClose,
  wide,
  children,
}: {
  title: string
  open: boolean
  onClose: () => void
  wide?: boolean
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open && !dialog.current?.open) {
      dialog.current?.showModal()
      // The browser would choose the button that closes it. On a phone a field would open the keyboard over the text.
      if (matchMedia('(pointer: fine)').matches)
        dialog.current
          ?.querySelector<HTMLElement>(
            'input:not([type]), input[type="text"], input[type="url"], input[type="password"], input[type="search"], textarea',
          )
          ?.focus()
    }
    if (!open && dialog.current?.open) dialog.current.close()
  }, [open])
  // When it leaves the page while it is open, closing it first brings the focus back to where it was.
  useLayoutEffect(() => {
    const element = dialog.current
    return () => element?.close()
  }, [])
  useLayer(open, onClose)
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      className={cx('dialog', wide && 'dialog-wide')}
      onClose={onClose}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {open && (
        <div className="dialog-body">
          <header className="flex items-start justify-between gap-4">
            <h2 className="head text-2xl">{title}</h2>
            <IconButton label={t('Close')} onClick={onClose}>
              <X className="size-5" />
            </IconButton>
          </header>
          {children}
        </div>
      )}
    </dialog>
  )
}

/** Asks before something is lost. The question names what happens; the button repeats the verb. */
export function useConfirm(): [
  ReactNode,
  (question: { title: string; text?: string; action: string }) => Promise<boolean>,
] {
  const [question, setQuestion] = useState<{
    title: string
    text?: string
    action: string
    answer: (yes: boolean) => void
  }>()
  const ask = useCallback(
    (next: { title: string; text?: string; action: string }) =>
      new Promise<boolean>((resolve) => setQuestion({ ...next, answer: resolve })),
    [],
  )
  const finish = (yes: boolean) => {
    question?.answer(yes)
    setQuestion(undefined)
  }
  return [
    <Dialog
      key="confirm"
      title={question?.title ?? ''}
      open={Boolean(question)}
      onClose={() => finish(false)}
    >
      {question?.text && <p className="text-muted">{question.text}</p>}
      <div className="flex justify-end gap-2">
        <Button onClick={() => finish(false)}>{t('Cancel')}</Button>
        <Button look="danger" onClick={() => finish(true)}>
          {question?.action}
        </Button>
      </div>
    </Dialog>,
    ask,
  ]
}

export function Switch({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string
  hint?: ReactNode
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="setting">
      <div className="min-w-0 flex-1">
        <label htmlFor={id}>{label}</label>
        {hint && <div className="hint">{hint}</div>}
      </div>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </div>
  )
}

export function Choice<Value extends string | number>({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string
  hint?: ReactNode
  value: Value
  options: [Value, string][]
  onChange: (value: Value) => void
}) {
  const id = useId()
  return (
    <div className="setting">
      <div className="min-w-0 flex-1">
        <label htmlFor={id}>{label}</label>
        {hint && <div className="hint">{hint}</div>}
      </div>
      <Select
        id={id}
        value={String(value)}
        onChange={(event) => {
          const found = options.find(([option]) => String(option) === event.target.value)
          if (found) onChange(found[0])
        }}
      >
        {options.map(([option, name]) => (
          <option key={String(option)} value={String(option)}>
            {name}
          </option>
        ))}
      </Select>
    </div>
  )
}

export function Select({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <span className={cx('select', className)}>
      <select {...props}>{children}</select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 size-4" />
    </span>
  )
}

/** A few options that are all visible, such as light, dark and system. */
export function Segments<Value extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string
  value: Value
  options: [Value, ReactNode][]
  onChange: (value: Value) => void
  className?: string
}) {
  const name = useId()
  return (
    <fieldset className={cx('segments', className)}>
      <legend className="sr-only">{label}</legend>
      {options.map(([option, text]) => (
        <label key={option} className="segment">
          <input
            type="radio"
            name={name}
            className="sr-only"
            checked={option === value}
            onChange={() => onChange(option)}
          />
          {text}
        </label>
      ))}
    </fieldset>
  )
}

export function Field({
  label,
  hint,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode }) {
  const id = useId()
  return (
    <div className={cx('field', className)}>
      <label htmlFor={id}>{label}</label>
      <input id={id} {...props} className="input" />
      {hint && <div className="hint">{hint}</div>}
    </div>
  )
}

export function TextArea({
  label,
  hint,
  className,
  ...props
}: ComponentProps<'textarea'> & { label: string; hint?: ReactNode }) {
  const id = useId()
  return (
    <div className={cx('field', className)}>
      <label htmlFor={id}>{label}</label>
      <textarea id={id} {...props} className="input" />
      {hint && <div className="hint">{hint}</div>}
    </div>
  )
}

/** Keeps what someone types and saves it when they leave the field, so no "Save" button is needed. */
export function useDraft<Value extends string | number>(
  value: Value,
  save: (value: string) => void,
) {
  const [draft, setDraft] = useState<string>()
  return {
    value: draft ?? String(value),
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onBlur: () => {
      if (draft !== undefined && draft !== String(value)) save(draft)
      setDraft(undefined)
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Enter' && event.currentTarget instanceof HTMLInputElement)
        event.currentTarget.blur()
    },
  }
}

/** A photo from a feed. When it cannot be loaded it disappears instead of showing a broken picture. */
export function Photo({
  src,
  alt = '',
  className,
  eager,
}: {
  src: string | null | undefined
  alt?: string
  className?: string
  eager?: boolean
}) {
  const [broken, setBroken] = useState<string>()
  if (!src || broken === src) return null
  return (
    <img
      src={src}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      className={cx('photo', className)}
      onError={() => setBroken(src)}
    />
  )
}

export function saveFile(name: string, content: string, type = 'text/plain'): void {
  const { files } = platform()
  if (files) {
    files.save(name, content).catch((error) => toast(messageOf(error), { tone: 'error' }))
    return
  }
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Opens the file picker of the system and returns the text of the chosen file. */
export const pickFile = async (accept: string): Promise<string | undefined> =>
  (await choose(accept, false))[0]?.text

/** The same for several files that belong together. */
export const pickFiles = (accept: string) => choose(accept, true)

const choose = (accept: string, several: boolean) =>
  platform().files?.pick(several) ??
  new Promise<{ name: string; text: string }[]>((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = several
    input.onchange = () =>
      resolve(
        Promise.all(
          [...(input.files ?? [])].map(async (file) => ({
            name: file.name,
            text: await file.text(),
          })),
        ),
      )
    input.oncancel = () => resolve([])
    input.click()
  })

/** Copies a text. Browsers offer the new way only over https, but many people open their server at home over http. */
export async function toClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text)
      return true
    }
    const field = document.createElement('textarea')
    field.value = text
    field.style.position = 'fixed'
    field.style.opacity = '0'
    const before = document.activeElement as HTMLElement | null
    // An open dialog blocks everything outside of it.
    ;(document.querySelector('dialog[open]') ?? document.body).append(field)
    field.select()
    const done = document.execCommand('copy')
    field.remove()
    before?.focus()
    if (done) return true
  } catch {}
  toast(t('The browser did not allow copying. Select the text and copy it yourself.'), {
    tone: 'error',
  })
  return false
}
