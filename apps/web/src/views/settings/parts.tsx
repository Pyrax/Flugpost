import { queries, useData, useRun } from '@flugpost/app/data'
import type { Input, Settings } from '@flugpost/core'
import type { ReactNode } from 'react'

/** The settings and a way to change some of them. A change is visible at once and undone if it fails. */
export function useSettings() {
  const { data } = useData('settings.get')
  const run = useRun()
  const set = async (patch: Input<'settings.update'>) => {
    const before = queries.getQueryData<Settings>(['settings.get', {}])
    if (before) {
      const next = { ...before } as Record<string, unknown>
      for (const [key, value] of Object.entries(patch)) {
        const old = next[key]
        next[key] =
          typeof value === 'object' && value !== null && !Array.isArray(value)
            ? { ...(old as object), ...value }
            : value
      }
      queries.setQueryData(['settings.get', {}], next)
    }
    const result = await run('settings.update', patch)
    if (result === false && before) queries.setQueryData(['settings.get', {}], before)
    return result !== false
  }
  return { settings: data, set }
}

export function Section({
  title,
  about,
  children,
}: {
  title: string
  about?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="settings-section">
      <h2 className="head text-xl">{title}</h2>
      {about && (
        <p className="mt-1 max-w-[62ch] text-[0.9375rem] text-muted leading-relaxed">{about}</p>
      )}
      <div className="mt-2">{children}</div>
    </section>
  )
}
