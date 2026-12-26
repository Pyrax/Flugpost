import { useData } from '@flugpost/app/data'
import { useBringBack } from '@flugpost/app/feeds'
import { closedFolders, editedFolder } from '@flugpost/app/folders'
import { t } from '@flugpost/app/language'
import { mailWindow } from '@flugpost/app/mail'
import type { Feed, Folder } from '@flugpost/core'
import { ChevronsDownUp, ChevronsUpDown, Compass, EyeOff, FolderPlus, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { feedWindow, hidesRead } from '../app/beside.ts'
import { leadTo } from '../app/router.ts'
import { Button, Dialog, IconButton } from '../ui/index.tsx'
import { AddFeed } from './AddFeed.tsx'
import { FeedsMenu, useOpmlFiles } from './FeedsMenu.tsx'
import { AboutAside, AsideRows, CleanUp, NewAddress } from './Leaving.tsx'
import { OpenedFile } from './Opened.tsx'

/** What can be done with all feeds, above the list of them that stands beside the articles. */
export function FeedsTools({ folders }: { folders: Folder[] }) {
  const isShort = hidesRead.use()
  const closed = closedFolders.use()
  const isAnyOpen = folders.some(({ id }) => !closed.includes(id))
  return (
    <>
      <IconButton label={t('Add a feed')} onClick={() => feedWindow.set('add')}>
        <Plus className="size-[1.15rem]" />
      </IconButton>
      <IconButton label={t('New folder')} onClick={() => editedFolder.set({})}>
        <FolderPlus className="size-[1.1rem]" />
      </IconButton>
      <FeedsMenu
        label={t('More')}
        first={[
          {
            label: t('Hide feeds without news'),
            icon: <EyeOff />,
            checked: isShort,
            run: () => hidesRead.set(!isShort),
          },
          folders.length > 1 && {
            label: isAnyOpen ? t('Close all folders') : t('Open all folders'),
            icon: isAnyOpen ? <ChevronsDownUp /> : <ChevronsUpDown />,
            run: () => closedFolders.set(isAnyOpen ? folders.map(({ id }) => id) : []),
          },
          'line',
        ]}
      />
    </>
  )
}

const close = () => feedWindow.set(undefined)

/** The windows for what the page of all feeds has in a narrow window. They open above any page. */
export function FeedWindows() {
  const now = feedWindow.use()
  const { data } = useData('feeds.list')
  const broken = data?.feeds.filter(({ error }) => error) ?? []
  const aside = data?.aside ?? []
  const isFixed = now === 'broken' && data !== undefined && broken.length === 0
  useEffect(() => {
    if (isFixed) close()
  }, [isFixed])
  return (
    <>
      <OpenedFile />
      {now === 'add' && <NewFeed />}
      {now === 'broken' && broken.length > 0 && <CleanUp feeds={broken} onClose={close} />}
      <Aside feeds={aside} isOpen={now === 'aside'} />
    </>
  )
}

function NewFeed() {
  const opml = useOpmlFiles()
  const isMail = Boolean(mailWindow.use())
  // The window for a mailbox goes on with what was typed here.
  useEffect(() => {
    if (isMail) close()
  }, [isMail])
  return (
    <Dialog title={t('Add a feed')} open onClose={close} asks>
      <AddFeed onAdded={close} />
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => leadTo({ view: 'feeds', id: 'discover' })}>
          <Compass className="size-4" /> {t('Discover feeds')}
        </Button>
        <Button
          onClick={() => {
            close()
            void opml.load()
          }}
        >
          {t('Import from another reader')}
        </Button>
      </div>
    </Dialog>
  )
}

/** The feeds that have a pause or wait for a new address. */
function Aside({ feeds, isOpen }: { feeds: Feed[]; isOpen: boolean }) {
  const [looking, setLooking] = useState<Feed>()
  const bringBack = useBringBack()
  const isOver = feeds.length === 0
  useEffect(() => {
    if (isOpen && isOver) close()
  }, [isOpen, isOver])
  const look = (feed: Feed) => {
    // Emails have no address that could be a new one.
    if (feed.mail) return void bringBack(feed)
    close()
    setLooking(feed)
  }
  return (
    <>
      <Dialog title={t('Set aside')} open={isOpen && !isOver} onClose={close}>
        <AboutAside />
        <AsideRows feeds={feeds} onLook={look} />
      </Dialog>
      {looking && <NewAddress feed={looking} onClose={() => setLooking(undefined)} />}
    </>
  )
}
