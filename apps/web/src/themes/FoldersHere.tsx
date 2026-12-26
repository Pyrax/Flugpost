import { useData, useRun } from '@flugpost/app/data'
import { isOnHome } from '@flugpost/app/folders'
import { t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { ListFilter } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { Menu } from '../ui/menu.tsx'

/** Whether the menu is open. The page around it stays then, so that someone can choose more than one folder. */
export const isChoosing = store(false)

/** Decides on Home itself which folders it takes its articles from. */
export function FoldersHere({ className = 'folders-here' }: { className?: string }) {
  const { data } = useData('feeds.list')
  const run = useRun()
  const place = useRef<HTMLDivElement>(null)
  /** Where the button was when someone chose a folder. Nothing as soon as the menu is closed. */
  const top = useRef<number>(undefined)
  const topNow = () => place.current?.getBoundingClientRect().top ?? 0
  // The stories above it change with the folders and need more or less room. While the menu is open, the page moves so
  // far that the list stays where it was.
  useLayoutEffect(() => {
    if (top.current === undefined) return
    const by = topNow() - top.current
    place.current?.closest('.home')?.scrollBy({ top: by, behavior: 'instant' })
  })
  if (!data?.folders.length) return null
  return (
    <div ref={place} className="flex">
      <Menu
        label={t('Folders on Home')}
        className={className}
        onToggle={(isOpen) => {
          top.current = undefined
          isChoosing.set(isOpen)
        }}
        trigger={
          <>
            <ListFilter className="size-4" /> {t('Folders')}
          </>
        }
        items={[
          { heading: t('Show on Home') },
          ...data.folders.map((folder) => ({
            id: folder.id,
            label: folder.name,
            checked: isOnHome(folder),
            stays: true,
            run: () => {
              top.current = topNow()
              void run('folders.update', { id: folder.id, options: { onHome: !isOnHome(folder) } })
            },
          })),
        ]}
      />
    </div>
  )
}
