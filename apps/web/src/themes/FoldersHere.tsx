import { useData } from '@flugpost/app/data'
import { editedFolder, useFolderOnHome } from '@flugpost/app/folders'
import { t } from '@flugpost/app/language'
import { FolderPlus } from 'lucide-react'
import { Menu } from '../ui/menu.tsx'

/** Decides on the front page itself which folders have a place there. */
export function FoldersHere() {
  const { data } = useData('feeds.list')
  const show = useFolderOnHome()
  if (!data?.feeds.length) return null
  return (
    <Menu
      label={t('Folders on the front page')}
      className="folders-here"
      trigger={
        <>
          <FolderPlus className="size-4" /> {t('Folders')}
        </>
      }
      items={[
        data.folders.length > 0 && { heading: t('Show on the front page') },
        ...data.folders.map(({ id, name, options }) => ({
          label: name,
          checked: options.home ?? false,
          stays: true,
          run: () => void show(id, !options.home),
        })),
        data.folders.length > 0 && 'line',
        { label: t('New folder'), icon: <FolderPlus />, run: () => editedFolder.set({}) },
      ]}
    />
  )
}
