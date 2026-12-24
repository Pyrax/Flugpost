import { usePackages } from '@flugpost/app/feeds'
import { plural, t } from '@flugpost/app/language'
import { useState } from 'react'
import { Button, Dialog, pickFile } from '../ui/index.tsx'

export const usePackageFile = () => usePackages(() => pickFile(''))

/** What a program is made of, to choose whose new versions appear among the feeds. */
export function PackagesDialog({
  packages: { packages, others, chosen, busy, toggle, toggleAll, close, follow },
}: {
  packages: ReturnType<typeof usePackageFile>
}) {
  const [filter, setFilter] = useState('')
  if (!packages) return null
  const words = filter.trim().toLowerCase()
  const shown = packages.filter(({ name }) => name.toLowerCase().includes(words))
  const isAll = shown.length > 0 && shown.every((entry) => chosen.has(entry))
  return (
    <Dialog title={plural(packages.length, '{n} package', '{n} packages')} open onClose={close}>
      <div className="grid gap-4">
        <p className="text-muted leading-relaxed">
          {t(
            'New versions of the chosen ones appear in the folder Releases. The list itself stays here, only the names you choose are looked up where they are published.',
          )}
        </p>
        {packages.length > 12 && (
          <input
            className="input"
            aria-label={t('Filter the packages')}
            placeholder={t('Filter the packages')}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
        )}
        {shown.length > 1 && (
          <label className="-mb-2 flex items-center gap-2.5 px-3 text-[0.9375rem]">
            <input
              type="checkbox"
              className="size-4 accent-accent"
              checked={isAll}
              onChange={() => toggleAll(shown)}
            />
            {words
              ? plural(shown.length, '{n} package found', 'All {n} packages found')
              : t('All {n} packages', { n: shown.length })}
          </label>
        )}
        <div className="grid max-h-[50vh] gap-1 overflow-y-auto rounded-ui border border-line p-3">
          {shown.map((entry) => (
            <label
              key={`${entry.kind} ${entry.name}`}
              className="flex items-center gap-2.5 py-0.5 text-[0.9375rem]"
            >
              <input
                type="checkbox"
                className="size-4 accent-accent"
                checked={chosen.has(entry)}
                onChange={() => toggle(entry)}
              />
              <span className="min-w-0 flex-1 truncate">{entry.name}</span>
              <span className="flex-none text-muted text-sm">{entry.service}</span>
            </label>
          ))}
        </div>
        {others.length > 0 && (
          <p className="text-muted text-sm leading-relaxed">
            {t('Left out, because nobody announces their new versions: {list}', {
              list: others.map(({ from, count }) => `${from} (${count})`).join(', '),
            })}
          </p>
        )}
        <Button
          look="solid"
          className="justify-self-end"
          busy={busy}
          disabled={chosen.size === 0}
          onClick={() => void follow()}
        >
          {plural(chosen.size, 'Follow {n} package', 'Follow {n} packages')}
        </Button>
      </div>
    </Dialog>
  )
}
