import type { ReactNode } from 'react'

export { useSettings } from '@flugpost/app/settings'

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
