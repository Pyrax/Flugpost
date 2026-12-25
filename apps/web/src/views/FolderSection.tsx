import { useRun } from '@flugpost/app/data'
import { closedFolders, editedFolder, foldOrOpen } from '@flugpost/app/folders'
import { plural, t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Feed, Folder, Output } from '@flugpost/core'
import { ArrowDown, ArrowUp, ArrowUpToLine } from 'lucide-react'
import type { ReactNode } from 'react'
import { pathOf } from '../app/router.ts'
import { FoldArrow } from '../reading/Tree.tsx'
import { cx } from '../ui/index.tsx'
import { FolderMenu } from './Folder.tsx'

/** With one tap, a page of a hundred feeds becomes a short list of folders. */
export function FoldAll({ folders }: { folders: Folder[] }) {
  const closed = closedFolders.use()
  if (folders.length < 3) return null
  const isAnyOpen = folders.some(({ id }) => !closed.includes(id))
  return (
    <button
      type="button"
      className="link reach -my-2 justify-self-end"
      onClick={() => closedFolders.set(isAnyOpen ? folders.map(({ id }) => id) : [])}
    >
      {isAnyOpen ? t('Close all folders') : t('Open all folders')}
    </button>
  )
}

interface Props {
  folder: Folder
  /** Its place among all folders. */
  at: number
  /** All feeds in it, also those that a search hides. */
  inside: Feed[]
  all: Output<'feeds.list'>
  /** While a search decides which feeds show. */
  staysOpen: boolean
}

/** A folder on the page of all feeds, with the rows of its feeds as children. */
export function FolderSection({ children, ...props }: Props & { children: ReactNode[] }) {
  const { folder, all, staysOpen } = props
  const isClosed = closedFolders.use().includes(folder.id) && !staysOpen
  return (
    <section>
      <FolderHead isOpen={!isClosed} {...props} />
      {!isClosed && children}
      {!isClosed && children.length === 0 && (
        <p className="py-3 text-muted text-sm">
          {t('This folder is empty.')}{' '}
          {all.feeds.length > 0 && (
            <button
              type="button"
              className="link"
              onClick={() => editedFolder.set({ id: folder.id })}
            >
              {t('Choose feeds')}
            </button>
          )}
        </p>
      )}
    </section>
  )
}

/** Its name shows and hides the feeds below, and a button of its own leads to the articles. */
function FolderHead({
  folder,
  at,
  inside,
  all: { folders },
  staysOpen,
  isOpen,
}: Props & { isOpen: boolean }) {
  const run = useRun()
  const { id, name, unread } = folder
  const move = (to: number) => {
    const others = folders.toSpliced(at, 1)
    return run('folders.sort', { ids: others.toSpliced(to, 0, folder).map(({ id }) => id) })
  }
  const lift = async () => {
    // It leaves the screen with that, so somebody should read where it is.
    if ((await move(0)) !== false) toast(t('{name} is at the top now', { name }))
  }
  const broken = inside.filter(({ error }) => error).length
  return (
    <div className="whole-line flex items-center gap-2 border-line border-b pb-1.5">
      {/* Where the longest word of a name would not fit beside them, the articles go below. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <h2 className="min-w-0 flex-1 basis-[min-content]">
          <button
            type="button"
            aria-expanded={isOpen}
            disabled={staysOpen}
            className="flex min-h-11 w-full items-center gap-[0.9rem] text-start"
            onClick={() => foldOrOpen(id)}
          >
            <FoldArrow isOpen={isOpen} className={cx('size-5', staysOpen && 'invisible')} />
            <span className="min-w-0">
              <span className="head wrap-break-word block text-xl">{name}</span>{' '}
              <span className="block text-muted text-sm">
                {plural(inside.length, '{n} feed', '{n} feeds')}
                {/* Below an open folder, the feed itself says it. */}
                {!isOpen && broken > 0 && (
                  <span className="text-alert">
                    {' · '}
                    {t('{n} with a problem', { n: broken })}
                  </span>
                )}
              </span>
            </span>
          </button>
        </h2>
        {inside.length > 0 && (
          <a
            href={pathOf({ view: 'folder', id })}
            aria-label={
              unread > 0
                ? t('{n} unread in {name}', { n: unread, name })
                : t('Articles in {name}', { name })
            }
            className="button button-line button-small ms-auto"
          >
            {unread > 0 ? plural(unread, '{n} unread', '{n} unread') : t('Articles')}
          </a>
        )}
      </div>
      <FolderMenu
        folder={folder}
        more={[
          // From the second place, moving up does the same.
          at > 1 && {
            label: t('Move to the top'),
            icon: <ArrowUpToLine />,
            run: () => void lift(),
          },
          {
            label: t('Move up'),
            icon: <ArrowUp />,
            disabled: at === 0,
            run: () => void move(at - 1),
          },
          {
            label: t('Move down'),
            icon: <ArrowDown />,
            disabled: at === folders.length - 1,
            run: () => void move(at + 1),
          },
        ]}
      />
    </div>
  )
}
