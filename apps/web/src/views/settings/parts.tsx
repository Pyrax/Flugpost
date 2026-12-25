import { clockAt, clockFrom, t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import { CircleAlert, Copy } from 'lucide-react'
import type { ReactNode } from 'react'
import { platform } from '../../app/platform.ts'
import { Button, toClipboard, useDraft } from '../../ui/index.tsx'

/** Whether only this computer knows an address. */
export const isLocal = (address: string) => /^(localhost|127\.|\[::1\])/.test(new URL(address).host)

export function Section({
  title,
  about,
  children,
}: {
  title?: string
  about?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="settings-section">
      {title && <h2 className="head text-xl">{title}</h2>}
      {about && (
        <p className="mt-1 max-w-[62ch] text-[0.9375rem] text-muted leading-relaxed">{about}</p>
      )}
      <div className="mt-2">{children}</div>
    </section>
  )
}

/** For the `ref` of a mistake. It may be above or below what a small window shows. */
export const inSight = (element: Element | null) => element?.scrollIntoView({ block: 'nearest' })

/** For a `ref`: brings the keyboard and a screen reader to what appeared in the place of something else. */
export const takeFocus = (element: HTMLElement | null) => element?.focus()

/**
 * What went wrong, above the button that someone has just used. With `retry`, it went wrong by itself, and nothing moves
 * away under the finger.
 */
export const Mistake = ({ children, retry }: { children: ReactNode; retry?: () => void }) => (
  <div
    ref={retry ? undefined : inSight}
    role="alert"
    className="flex items-start gap-2 text-[0.9375rem] text-alert leading-snug"
  >
    <CircleAlert className="mt-0.5 size-4 flex-none" />{' '}
    <span className="wrap-anywhere min-w-0 flex-1">{children}</span>
    {retry && (
      <Button small onClick={retry}>
        {t('Try again')}
      </Button>
    )}
  </div>
)

/**
 * A time of day. With its first digit 11:30 is 01:00 for a moment, and a field that gets this back from the settings would
 * take the next digit for a new hour. So it is saved like a text, once someone leaves the field. The field that WebKit has
 * for a time does not go on to the minutes either, so the desktop app has one for text.
 */
export function TimeField({
  value,
  onSave,
  ...props
}: {
  value: string
  onSave: (value: string) => unknown
  id?: string
  'aria-label'?: string
}) {
  const isText = platform().kind === 'desktop'
  const draft = useDraft(isText ? clockAt(value) : value, (typed) => {
    const time = isText ? clockFrom(typed) : typed
    return time && onSave(time)
  })
  if (!isText) return <input type="time" className="input !w-auto" {...props} {...draft} />
  return (
    <input
      className="input !w-28"
      onClick={({ currentTarget }) => currentTarget.select()}
      {...props}
      {...draft}
    />
  )
}

/** Something to pass on, such as a key or a link. */
export const ToCopy = ({ text, action, done }: { text: string; action: string; done: string }) => (
  <>
    <code className="select-all break-all rounded-ui bg-raised p-3">{text}</code>
    <Button
      look="solid"
      className="justify-self-end"
      data-first
      onClick={async () => {
        if (await toClipboard(text)) toast(done)
      }}
    >
      <Copy className="size-4" /> {action}
    </Button>
  </>
)
