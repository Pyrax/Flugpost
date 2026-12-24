import { t } from '@flugpost/app/language'
import type { ReactNode } from 'react'
import { platform } from '../../app/platform.ts'
import { Button } from '../../ui/index.tsx'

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

/** On a phone a folder has an address that nobody can type or read, so it is only chosen. */
export function ChosenFolder({
  folder,
  title,
  problem,
  onChange,
}: {
  folder: string
  title: string
  problem?: string
  onChange: (folder: string) => void
}) {
  const { nameFolder, pickFolder } = platform()
  return (
    <div className="setting">
      <div className="min-w-0">
        <div className="font-semibold text-[0.9375rem]">{t('Folder')}</div>
        <div className={problem ? 'hint !text-alert' : 'hint'}>
          {problem ?? (folder ? nameFolder?.(folder) : t('None yet'))}
        </div>
      </div>
      <span className="flex gap-2">
        {folder && (
          <Button small onClick={() => onChange('')}>
            {t('Stop')}
          </Button>
        )}
        <Button
          small
          onClick={async () => {
            const chosen = await pickFolder?.(title)
            if (chosen) onChange(chosen)
          }}
        >
          {t(folder ? 'Choose another' : 'Choose')}
        </Button>
      </span>
    </div>
  )
}
