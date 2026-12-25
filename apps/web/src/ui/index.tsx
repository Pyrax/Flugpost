import { messageOf } from '@flugpost/app/data'
import { number, t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { toast } from '@flugpost/app/toast'
import { ArrowLeft, ChevronDown, LoaderCircle, Search, X } from 'lucide-react'
import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { photoFrom } from '../app/photos.ts'
import { platform, rescueFrom } from '../app/platform.ts'
import { navigate, pathOf, type Route, readRoute, useLayer } from '../app/router.ts'
import { textOf } from '../client/text.ts'

export const cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(' ')

type ButtonProps = ComponentProps<'button'> & {
  look?: 'solid' | 'line' | 'quiet' | 'danger'
  small?: boolean
  busy?: boolean
}

export function Button({
  look = 'line',
  small,
  busy,
  onClick,
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      aria-busy={busy || undefined}
      // One that is `disabled` would lose the focus of the keyboard.
      aria-disabled={busy || undefined}
      onClick={busy ? (event) => event.preventDefault() : onClick}
      {...props}
      className={cx('button', `button-${look}`, small && 'button-small', className)}
    >
      {busy && <Spinner />}
      {children}
    </button>
  )
}

/** A link that leaves the app. */
export const WebLink = ({ className, children, ...props }: ComponentProps<'a'>) => (
  <a target="_blank" rel="noopener noreferrer" {...props} className={cx('link', className)}>
    {children}
  </a>
)

/** A button that shows only an icon. The label is read aloud and appears as a tooltip. */
export function IconButton({
  label,
  shortcut,
  className,
  children,
  ...props
}: ComponentProps<'button'> & { label: string; shortcut?: string }) {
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

/** One that leads to a page, which can also open in a new tab. */
export function IconLink({
  label,
  shortcut,
  className,
  to,
  ...props
}: ComponentProps<'a'> & { label: string; shortcut?: string; to: Route }) {
  const href = pathOf(to)
  return (
    <a
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      {...props}
      href={href}
      // By itself, the link would open a moment later, when an iPhone no longer brings up the keyboard for the search.
      onClick={(event) => {
        const isOpen = href === pathOf(readRoute())
        if (isOpen || event.ctrlKey || event.metaKey || event.shiftKey) return
        event.preventDefault()
        navigate(to)
      }}
      className={cx('icon-button', className)}
    />
  )
}

export const Spinner = ({ className }: { className?: string }) => (
  <LoaderCircle aria-hidden className={cx('size-[1.1em] animate-spin', className)} />
)

/** The number beside a name, unless there is nothing to count. */
export const Count = ({ value }: { value: number | undefined }) =>
  value ? <span className="count">{number(value)}</span> : null

export const Loading = () => (
  <div role="status" className="loading">
    <Spinner />
    <span>{t('Loading')}</span>
  </div>
)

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
      {children && <p className="max-w-[44ch] text-balance text-muted">{children}</p>}
      {action && <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  )
}

export function Problem({ error, retry }: { error: Error; retry?: () => void }) {
  const help = rescueFrom(error) ?? retry
  return (
    <Empty
      title={t('This did not load')}
      action={
        help && (
          <Button look="solid" onClick={help}>
            {t(help === retry ? 'Try again' : 'See what helps')}
          </Button>
        )
      }
    >
      {messageOf(error)}
    </Empty>
  )
}

export function Dialog({
  title,
  open,
  onClose,
  onBack,
  wide,
  stays,
  asks,
  children,
}: {
  title: string
  open: boolean
  onClose: () => void
  /** Leads to the step before, also with the back button of a phone. */
  onBack?: () => void
  wide?: boolean
  /** For something that is never shown again. A click beside it does not close it. */
  stays?: boolean
  /** It has nothing but a field, which then takes the focus on a phone too. */
  asks?: boolean
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  /** Selecting text may start inside and end beside the dialog. */
  const isBeside = useRef(false)
  /**
   * The title under which someone has typed. A tap beside the dialog must not throw that away, such as a key from
   * another app. With another title, such as the name of a new folder, it is saved.
   */
  const typedIn = useRef<string>(undefined)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another title means another step, with fields of its own
  useEffect(() => {
    const isNew = open && !dialog.current?.open
    if (isNew) {
      typedIn.current = undefined
      dialog.current?.showModal()
    }
    // The browser would choose the button that closes it. On a phone a field would open the keyboard over the text.
    const isLost = isNew || document.activeElement === document.body
    if (open && isLost && (asks || matchMedia('(pointer: fine)').matches))
      dialog.current
        ?.querySelector<HTMLElement>(
          '[data-first], input:not([type]), input[type="text"], input[type="email"]:enabled, input[type="url"], input[type="password"], input[type="search"], textarea',
        )
        ?.focus()
    if (!open && dialog.current?.open) dialog.current.close()
  }, [open, title, asks])
  // When it leaves the page while it is open, closing it first brings the focus back to where it was.
  useLayoutEffect(() => {
    const element = dialog.current
    return () => element?.close()
  }, [])
  useLayer(open, onClose)
  useLayer(open && Boolean(onBack), onBack ?? onClose)
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes a dialog by itself
    <dialog
      ref={dialog}
      aria-label={title}
      className={cx('dialog', wide && 'dialog-wide')}
      // A question inside of it tells this one when it closes too.
      onClose={(event) => event.target === event.currentTarget && onClose()}
      onInput={({ target }) => {
        if ((target as Element).matches('form :is(textarea, input):not([type="checkbox"])'))
          typedIn.current = title
      }}
      onPointerDown={(event) => {
        const canClose = !stays && typedIn.current !== title
        isBeside.current = canClose && event.target === event.currentTarget
      }}
      // Closing it earlier would let the tap go through to what lies below.
      onClick={(event) => {
        if (isBeside.current && event.target === event.currentTarget) onClose()
      }}
    >
      {open && (
        <div className="dialog-body">
          <header className="flex items-start justify-between gap-4">
            {onBack && (
              <IconButton label={t('Back')} className="-ms-2.5 -me-2 flex-none" onClick={onBack}>
                <ArrowLeft className="size-5" />
              </IconButton>
            )}
            <h2 className="head hyphens-auto wrap-anywhere min-w-0 flex-1">{title}</h2>
            <IconButton label={t('Close')} className="-me-2.5 flex-none" onClick={onClose}>
              <X className="size-5" />
            </IconButton>
          </header>
          {children}
        </div>
      )}
      <p role="status" aria-atomic={false} className="sr-only" />
    </dialog>
  )
}

interface Question {
  title: string
  text?: string
  action: string
  /** Nothing is lost, so the button does not warn. */
  isSafe?: boolean
}

/** Asks before something is lost. The question names what happens; the button repeats the verb. */
export function useConfirm(): [ReactNode, (question: Question) => Promise<boolean>] {
  const [question, setQuestion] = useState<Question & { answer: (yes: boolean) => void }>()
  const ask = useCallback(
    (next: Question) =>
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
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={() => finish(false)}>{t('Cancel')}</Button>
        <Button look={question?.isSafe ? 'solid' : 'danger'} onClick={() => finish(true)}>
          {question?.action}
        </Button>
      </div>
    </Dialog>,
    ask,
  ]
}

/** Explains a field or a switch, and is read aloud with it. */
const Hint = ({ id, children }: { id: string; children: ReactNode }) =>
  children && (
    <div id={`${id}-hint`} className="hint wrap-anywhere [&_a]:relative [&_a]:z-1">
      {children}
    </div>
  )
const hintOf = (id: string, hint: ReactNode) => (hint ? `${id}-hint` : undefined)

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
    <div className="setting relative">
      <div className="max-w-full flex-1">
        {/* It reaches over the whole row, below the switch and links. A tap anywhere is meant for the switch. */}
        <label htmlFor={id} className="after:absolute after:inset-0">
          {label}
        </label>
        <Hint id={id}>{hint}</Hint>
      </div>
      <input
        id={id}
        aria-describedby={hintOf(id, hint)}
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
      {/* Where little would be left for these words, the choice goes below them. */}
      <div className={cx('min-w-0 max-w-full flex-1', hint ? 'basis-40' : 'basis-28')}>
        <label htmlFor={id}>{label}</label>
        <Hint id={id}>{hint}</Hint>
      </div>
      <Select
        id={id}
        aria-describedby={hintOf(id, hint)}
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

export const Select = (props: ComponentProps<'select'>) => (
  <span className="select">
    <select {...props} />
    <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 size-4" />
  </span>
)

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
  /** One that is not there yet can keep its place. */
  options: [value: Value, text: ReactNode, isOff?: boolean][]
  onChange: (value: Value) => void
  className?: string
}) {
  const name = useId()
  return (
    <fieldset className={cx('segments', className)}>
      <legend className="sr-only">{label}</legend>
      {options.map(([option, text, isOff]) => (
        <label key={option} className="segment">
          <input
            type="radio"
            name={name}
            className="sr-only"
            disabled={isOff}
            checked={option === value}
            onChange={() => onChange(option)}
          />
          {text}
        </label>
      ))}
    </fieldset>
  )
}

/** One of several things that can be chosen, such as the feeds of a folder. */
export function Checkbox({
  checked,
  onChange,
  className = 'gap-2.5 py-0.5',
  children,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  className?: string
  children: ReactNode
}) {
  return (
    <label
      className={cx(
        'flex items-center wrap-anywhere text-[0.9375rem] pointer-coarse:min-h-11',
        className,
      )}
    >
      <input
        type="checkbox"
        className="size-4 flex-none accent-accent pointer-coarse:size-5"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {children}
    </label>
  )
}

export function Field({
  label,
  hint,
  className,
  ...props
}: ComponentProps<'input'> & { label: string; hint?: ReactNode }) {
  const id = useId()
  return (
    <div className={cx('field', className)}>
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-describedby={hintOf(id, hint)} {...props} className="input" />
      <Hint id={id}>{hint}</Hint>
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
      <textarea id={id} aria-describedby={hintOf(id, hint)} {...props} className="input" />
      <Hint id={id}>{hint}</Hint>
    </div>
  )
}

/** A field with a magnifying glass, which narrows down what is below it. */
export const SearchField = ({
  label,
  className,
  ...props
}: ComponentProps<'input'> & { label: string }) => (
  <label className={cx('relative flex-1', className)}>
    <Search aria-hidden className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
    <input placeholder={label} {...props} className="input !ps-9" aria-label={label} />
  </label>
)

/**
 * The back button takes a field away while someone is still in it, and Android may end an app that somebody left. What
 * they typed is not lost.
 */
function useOnLeave(finish: () => unknown) {
  const latest = useRef(finish)
  latest.current = finish
  useEffect(() => {
    const onHide = () => document.hidden && void latest.current()
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      void latest.current()
    }
  }, [])
}

/**
 * Keeps what someone types and saves it when they leave the field, so no "Save" button is needed. Where `save` resolves
 * with false, the text goes back into the field and can be corrected.
 */
export function useDraft(value: string, save: (value: string) => unknown) {
  const [draft, setDraft] = useState<string>()
  const finish = async () => {
    if (draft === undefined || draft === value) return
    if ((await save(draft)) === false) setDraft((now) => now ?? draft)
  }
  const onBlur = () => {
    void finish()
    setDraft(undefined)
  }
  useOnLeave(onBlur)
  return {
    value: draft ?? value,
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onBlur,
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      // The Enter that ends a Japanese or Chinese word stays in the field.
      if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
      if (event.currentTarget instanceof HTMLInputElement) event.currentTarget.blur()
    },
  }
}

/** Pictures that were on the screen before. */
const known = new Set<string>()
export const isKnown = (address: string) => known.has(address)

/** A picture that was on the screen before is there at once, and any other appears softly. */
export const soft = (address: string, eager?: boolean) =>
  ({
    src: address,
    loading: eager || known.has(address) ? 'eager' : 'lazy',
    decoding: known.has(address) ? 'sync' : 'async',
    // It can be drawn before `onLoad`, so it is pale from the beginning and does not turn pale then.
    style: known.has(address) ? undefined : { opacity: 0.3 },
    onLoad({ currentTarget }: { currentTarget: HTMLImageElement }) {
      if (!known.has(address)) currentTarget.animate({ opacity: [0.3, 1] }, 200)
      known.add(address)
      currentTarget.style.opacity = ''
    },
  }) as const

/** Photos that do not exist. They take no room the next time, so nothing has to move up. */
const missing = new Set<string>()

/** How often the connection came back. */
const returns = store(0)
addEventListener('online', () => {
  missing.clear()
  returns.set((count) => count + 1)
})

/** Whether a picture could not be loaded. Once the connection is back, it gets another try. */
export function useBroken(address: string | null | undefined): [boolean, () => void] {
  const [broken, setBroken] = useState<string>()
  const attempt = `${returns.use()} ${address}`
  return [broken === attempt, () => setBroken(attempt)]
}

/** A photo from a feed. When it cannot be loaded it disappears instead of showing a broken picture. */
export function Photo({
  src,
  className,
  eager,
}: {
  src: string | null | undefined
  className?: string
  eager?: boolean
}) {
  const [isBroken, onBroken] = useBroken(src)
  if (!src || isBroken || missing.has(src)) return null
  return (
    <img
      {...soft(photoFrom(src), eager)}
      alt=""
      referrerPolicy="no-referrer"
      draggable={false}
      className={cx('photo', className)}
      onError={() => {
        if (navigator.onLine) missing.add(src)
        onBroken()
      }}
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
  (await pickFiles(accept, false))[0]?.text

/** The same for several files that belong together. */
export const pickFiles = (accept: string, several = true) =>
  platform()
    .files?.pick?.(several)
    .catch((error) => {
      toast(messageOf(error), { tone: 'error' })
      return []
    }) ??
  new Promise<{ name: string; text: string }[]>((resolve) => {
    const input = document.createElement('input')
    Object.assign(input, { type: 'file', accept, multiple: several, hidden: true })
    // Outside of the page, WebKit throws it away while someone is still choosing, and the file never arrives.
    document.body.append(input)
    const read = async (file: File) => ({ name: file.name, text: await textOf(file) })
    input.onchange = () => {
      input.remove()
      resolve(Promise.all([...(input.files ?? [])].map(read)))
    }
    input.oncancel = () => {
      input.remove()
      resolve([])
    }
    input.click()
  })

/**
 * Copies a text, or one that the engine still has to write, which may fail and be nothing then. Browsers offer the new
 * way only over https, but many people open their server at home over http.
 */
export async function toClipboard(coming: string | Promise<string | undefined>): Promise<boolean> {
  const { copy } = platform()
  try {
    if (!copy && typeof coming !== 'string' && navigator.clipboard && 'ClipboardItem' in window) {
      // Safari allows copying only in the moment of a tap, but the text itself may follow later. Without a text this has
      // to fail, or it would empty the clipboard. Safari would copy a reason, so there is none.
      const blob = coming.then((text) =>
        text === undefined ? Promise.reject() : new Blob([text], { type: 'text/plain' }),
      )
      const isDone = await navigator.clipboard
        .write([new ClipboardItem({ 'text/plain': blob })])
        .then(
          () => true,
          () => false,
        )
      if (isDone) return true
    }
    const text = await coming
    if (text === undefined) return false
    if (copy) {
      await copy(text)
      return true
    }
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
  toast(t('Copying did not work. Select the text and copy it yourself.'), {
    tone: 'error',
  })
  return false
}
