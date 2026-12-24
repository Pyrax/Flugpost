import { toast } from '@flugpost/app/toast'
import { Copy } from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'
import { Button, toClipboard } from '../../ui/index.tsx'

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

/** For `onSubmit`: a second tap does nothing while the first is at work. Otherwise it makes a second key or group. */
export const once =
  (work: () => Promise<unknown>) =>
  async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const form = event.currentTarget
    if (form.ariaBusy) return
    form.ariaBusy = 'true'
    await work()
    form.ariaBusy = null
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
