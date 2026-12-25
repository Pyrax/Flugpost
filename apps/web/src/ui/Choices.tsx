import { t } from '@flugpost/app/language'
import { type ReactNode, useState } from 'react'
import { SearchField } from './index.tsx'

/** A box with feeds to tick. A long one gets a field that narrows it down. */
export function Choices<Item>({
  items,
  nameOf,
  children,
}: {
  items: Item[]
  nameOf: (item: Item) => string
  children: (item: Item) => ReactNode
}) {
  const [filter, setFilter] = useState('')
  const words = filter.trim().toLowerCase()
  const found = items.filter((item) => nameOf(item).toLowerCase().includes(words))
  return (
    <div className="grid gap-2 pt-2">
      {items.length > 15 && (
        <SearchField
          label={t('Filter your feeds')}
          placeholder={t('Filter')}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          // It would save the form around it.
          onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
        />
      )}
      <div className="choices">
        {found.length === 0 && <p className="py-2 text-muted">{t('No feed of this name.')}</p>}
        {found.map(children)}
      </div>
    </div>
  )
}
