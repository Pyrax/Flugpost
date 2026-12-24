import { useData, useRun } from '@flugpost/app/data'
import { useAddFeed, useBringBack, useOpml, useSetAside, useUnsubscribe } from '@flugpost/app/feeds'
import { editedFolder } from '@flugpost/app/folders'
import { t } from '@flugpost/app/language'
import { useRefresh } from '@flugpost/app/lists'
import { aboutChoice, mailWindow } from '@flugpost/app/mail'
import { toast } from '@flugpost/app/toast'
import type { Feed, Folder } from '@flugpost/core'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Download,
  Ellipsis,
  FolderPlus,
  KeyRound,
  Mail,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { siteOffer } from '../app/arrivals.ts'
import { leavePage, navigate, pathOf } from '../app/router.ts'
import { FeedIcon } from '../reading/Tree.tsx'
import {
  Button,
  cx,
  Dialog,
  Empty,
  Field,
  Loading,
  Problem,
  pickFile,
  SearchField,
  Segments,
  Select,
  Switch,
  saveFile,
  useDraft,
} from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { Discover } from './Discover.tsx'
import { AiOptions, FolderMenu } from './Folder.tsx'
import { AsideFeeds, BrokenFeeds, lastArticle, NewAddress } from './Leaving.tsx'
import { PackagesDialog, usePackageFile } from './Packages.tsx'
import { Found, openFeed, ServicesFor } from './Sources.tsx'
import { Statistics } from './Statistics.tsx'

type Tab = 'yours' | 'discover' | 'statistics'

export function Feeds({ tab = 'yours' }: { tab?: string }) {
  const now: Tab = tab === 'discover' || tab === 'statistics' ? tab : 'yours'
  return (
    <div className="page">
      <div className="page-inner panel page-panel">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="head text-3xl">{t('Feeds')}</h1>
          <Segments<Tab>
            label={t('Feeds')}
            value={now}
            options={[
              ['yours', t('Your feeds')],
              ['discover', t('Discover')],
              ['statistics', t('Statistics')],
            ]}
            onChange={(next) =>
              navigate(
                { view: 'feeds', id: next === 'yours' ? undefined : next },
                { replace: true },
              )
            }
          />
        </div>
        {now === 'yours' && <YourFeeds isNew={tab === 'add'} />}
        {now === 'discover' && <Discover />}
        {now === 'statistics' && <Statistics />}
      </div>
    </div>
  )
}

/** Adds a feed by the address of a feed or a website. When a site offers several, the person chooses. */
export function AddFeed({ stay, focus }: { stay?: boolean; focus?: boolean }) {
  const finder = useAddFeed(stay ? undefined : openFeed)
  const { text, setText, busy, problem, find } = finder
  const offer = siteOffer.use()
  // biome-ignore lint/correctness/useExhaustiveDependencies: every shared website is looked for once
  useEffect(() => {
    if (!offer) return
    siteOffer.set(undefined)
    setText(offer)
    void find(offer)
  }, [offer])
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void find()
        }}
      >
        <input
          className="input"
          aria-label={t('Website or feed')}
          placeholder={t('Name or address of a website')}
          autoCapitalize="none"
          spellCheck={false}
          // biome-ignore lint/a11y/noAutofocus: someone who came here to add a website types it straight away
          autoFocus={focus}
          value={text}
          aria-invalid={Boolean(problem)}
          onChange={(event) => setText(event.target.value)}
        />
        <Button look="solid" type="submit" busy={busy} disabled={!text.trim()}>
          {!busy && <Plus className="size-4" />}
          {t('Add')}
        </Button>
      </form>
      <Found finder={finder} />
      {!finder.found && <ServicesFor text={text} open={stay ? undefined : openFeed} />}
    </div>
  )
}

export const useOpmlFiles = () =>
  useOpml(
    () => pickFile('.opml,.xml,text/xml,application/xml'),
    (name, text) => saveFile(name, text, 'text/x-opml'),
  )

function YourFeeds({ isNew }: { isNew: boolean }) {
  const { data, error, refetch } = useData('feeds.list')
  const opml = useOpmlFiles()
  const packages = usePackageFile()
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState<Feed>()
  const [looking, setLooking] = useState<Feed>()
  const bringBack = useBringBack()
  // Emails have no address that could be a new one.
  const look = (feed: Feed) => (feed.mail ? void bringBack(feed) : setLooking(feed))
  if (error) return <Problem error={error} retry={() => void refetch()} />
  if (!data) return <Loading />

  const words = filter.trim().toLowerCase()
  const matching = (feeds: Feed[]) =>
    feeds.filter(({ title, url }) => `${title} ${url}`.toLowerCase().includes(words))
  const matches = matching(data.feeds)
  const rest = matches.filter(({ folderId }) => !folderId)
  const row = (feed: Feed) => (
    <FeedRow key={feed.id} feed={feed} onEdit={() => setEditing(feed)} onLook={() => look(feed)} />
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-7">
      <AddFeed focus={isNew} />
      {data.feeds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            className="min-w-40"
            label={t('Filter your feeds')}
            placeholder={t('Filter')}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
          <Button onClick={() => editedFolder.set({})}>
            <FolderPlus className="size-4" /> {t('New folder')}
          </Button>
          <Menu
            label={t('Import and export')}
            className="button button-line"
            trigger={<Ellipsis className="size-5" />}
            items={[
              {
                label: t('Follow emails'),
                hint: t('Such as newsletters, from your mailbox'),
                icon: <Mail />,
                run: () => mailWindow.set({}),
              },
              'line',
              {
                label: t('Import feeds'),
                hint: t('OPML file'),
                icon: <Upload />,
                run: () => void opml.load(),
              },
              {
                label: t('Follow the packages of a project'),
                hint: 'package.json, SBOM, requirements.txt …',
                icon: <PackagePlus />,
                run: () => void packages.load(),
              },
              {
                label: t('Export feeds'),
                hint: t('OPML file'),
                icon: <Download />,
                run: () => void opml.save(),
              },
            ]}
          />
        </div>
      )}
      {!words && <BrokenFeeds feeds={data.feeds.filter(({ error }) => error)} />}
      {data.feeds.length === 0 && (
        <Empty
          title={t('No feeds yet')}
          action={
            <>
              <Button look="solid" onClick={() => navigate({ view: 'feeds', id: 'discover' })}>
                {t('Discover feeds')}
              </Button>
              <Button onClick={() => void opml.load()}>{t('Import from another reader')}</Button>
            </>
          }
        >
          {t(
            'Add a website above, pick from well-known feeds or bring your feeds from another reader.',
          )}
        </Empty>
      )}
      {data.folders.map((entry) => {
        const feeds = matches.filter(({ folderId }) => folderId === entry.id)
        if (words && feeds.length === 0) return null
        return (
          <section key={entry.id}>
            <FolderHead folder={entry} folders={data.folders} />
            {feeds.length > 0 ? (
              feeds.map(row)
            ) : (
              <p className="py-3 text-muted text-sm">{t('This folder is empty.')}</p>
            )}
          </section>
        )
      })}
      {rest.length > 0 && (
        <section>
          {data.folders.length > 0 && (
            <h2 className="head border-line border-b pb-2.5 text-xl">{t('Without a folder')}</h2>
          )}
          {rest.map(row)}
        </section>
      )}
      {/* What the app kept from the time before there was such a list does not have it. */}
      <AsideFeeds feeds={matching(data.aside ?? [])} onLook={look} />
      {looking && <NewAddress feed={looking} onClose={() => setLooking(undefined)} />}
      {editing && (
        <EditFeed
          feed={data.feeds.find(({ id }) => id === editing.id) ?? editing}
          folders={data.folders}
          onClose={() => setEditing(undefined)}
        />
      )}
      <PackagesDialog packages={packages} />
    </div>
  )
}

interface FeedActions {
  feed: Feed
  onEdit: () => void
  onLook: () => void
  /** After it was removed or set aside. */
  onGone?: () => void
}

function FeedMenu({ feed, onEdit, onLook, onGone }: FeedActions) {
  const refresh = useRefresh()
  const remove = useUnsubscribe()
  const setAside = useSetAside()
  return (
    <Menu
      label={t('Options for {name}', { name: feed.title })}
      trigger={<Ellipsis className="size-5" />}
      items={[
        { label: t('Edit'), icon: <Pencil />, run: onEdit },
        { label: t('Check now'), icon: <RefreshCw />, run: () => void refresh(feed.id) },
        Boolean(feed.error && !feed.groupId && !feed.mail) && {
          label: t('Look for a new address'),
          icon: <Search />,
          run: onLook,
        },
        Boolean(feed.error) &&
          feed.mail && {
            label: t('Enter the password again'),
            icon: <KeyRound />,
            run: () => mailWindow.set({ mailbox: feed.mail?.mailbox, isConnecting: true }),
          },
        'line',
        {
          label: t('Set aside'),
          hint: t('Not checked until you bring it back'),
          icon: <Archive />,
          disabled: Boolean(feed.groupId),
          run: () => void setAside(feed).then((isGone) => isGone && onGone?.()),
        },
        {
          label: t('Unsubscribe'),
          icon: <Trash2 />,
          danger: true,
          disabled: Boolean(feed.groupId),
          hint: feed.groupId ? t('Assigned by your administrator') : undefined,
          run: () => void remove(feed).then((isGone) => isGone && onGone?.()),
        },
      ]}
    />
  )
}

/** The same menu on the page of a feed, because there someone notices that they no longer want it. */
export function FeedTools({ id }: { id: string }) {
  const { data } = useData('feeds.list')
  const [open, setOpen] = useState<'edit' | 'look'>()
  const feed = data?.feeds.find((feed) => feed.id === id)
  if (!data || !feed) return null
  const close = () => setOpen(undefined)
  return (
    <>
      <FeedMenu
        feed={feed}
        onEdit={() => setOpen('edit')}
        onLook={() => setOpen('look')}
        onGone={() => leavePage(id)}
      />
      {open === 'edit' && <EditFeed feed={feed} folders={data.folders} onClose={close} />}
      {open === 'look' && <NewAddress feed={feed} onClose={close} />}
    </>
  )
}

function FeedRow(props: FeedActions) {
  const { feed } = props
  return (
    <div className="feed-row">
      <FeedIcon feed={feed} className="!size-5" />
      <div className="min-w-0 flex-1">
        <a
          href={pathOf({ view: 'feed', id: feed.id })}
          className="block truncate font-medium hover:underline"
        >
          {feed.title}
        </a>
        <div className={cx('truncate text-sm', feed.error ? 'text-alert' : 'text-muted')}>
          {feed.error ?? lastArticle(feed)}
        </div>
      </div>
      <span className="text-muted text-sm tabular-nums">{feed.unread > 0 && feed.unread}</span>
      <FeedMenu {...props} />
    </div>
  )
}

function FolderHead({ folder, folders }: { folder: Folder; folders: Folder[] }) {
  const run = useRun()
  const { id, name } = folder
  const move = (step: -1 | 1) => {
    const ids = folders.map((folder) => folder.id)
    const at = ids.indexOf(id)
    ids.splice(at + step, 0, ...ids.splice(at, 1))
    void run('folders.sort', { ids })
  }
  return (
    <div className="flex items-center gap-2 border-line border-b pb-1.5">
      <h2 className="head flex-1 text-xl">
        <a href={pathOf({ view: 'folder', id })} className="hover:underline">
          {name}
        </a>
      </h2>
      <FolderMenu
        folder={folder}
        more={[
          {
            label: t('Move up'),
            icon: <ArrowUp />,
            disabled: id === folders[0]?.id,
            run: () => move(-1),
          },
          {
            label: t('Move down'),
            icon: <ArrowDown />,
            disabled: id === folders.at(-1)?.id,
            run: () => move(1),
          },
        ]}
      />
    </div>
  )
}

/** No folder has this id. */
const newFolder = 'new'

function EditFeed({
  feed,
  folders,
  onClose,
}: {
  feed: Feed
  folders: Folder[]
  onClose: () => void
}) {
  const run = useRun()
  const title = useDraft(
    feed.title,
    (next) => void run('feeds.update', { id: feed.id, title: next }),
  )
  const set = (options: Feed['options']) => void run('feeds.update', { id: feed.id, options })
  return (
    <Dialog title={feed.title} open onClose={onClose}>
      <div className="grid gap-4">
        <Field
          label={t('Name')}
          hint={!feed.mail && t('Empty brings back the name of the publisher.')}
          maxLength={200}
          {...title}
        />
        <div className="field">
          <label htmlFor="feed-folder">{t('Folder')}</label>
          <Select
            id="feed-folder"
            value={feed.folderId ?? ''}
            onChange={({ target: { value } }) =>
              value === newFolder
                ? editedFolder.set({ feed: feed.id })
                : void run('feeds.update', { id: feed.id, folderId: value || null })
            }
          >
            <option value="">{t('No folder')}</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
            <option value={newFolder}>{t('New folder …')}</option>
          </Select>
        </div>
        <div>
          {!feed.mail && (
            <Switch
              label={t('Always load whole articles')}
              hint={t('Not only when the feed sends a teaser')}
              checked={feed.options.fullText ?? false}
              onChange={(fullText) => set({ fullText })}
            />
          )}
          <Switch
            label={t('Include in notifications')}
            checked={feed.options.notify ?? true}
            onChange={(notify) => set({ notify })}
          />
          {feed.mail && (
            <>
              <Switch
                label={t('Show pictures at once')}
                hint={t('They tell the sender that you opened the email')}
                checked={feed.options.pictures ?? false}
                onChange={(pictures) => set({ pictures })}
              />
              <Switch
                label={t('Allow AI and connected services')}
                hint={t('Off, these emails stay between you and your mailbox')}
                checked={feed.options.outside ?? false}
                onChange={(outside) => set({ outside })}
              />
            </>
          )}
        </div>
        {(!feed.mail || feed.options.outside) && (
          <AiOptions
            value={feed.options.ai ?? {}}
            folder={folders.find(({ id }) => id === feed.folderId)?.options.ai ?? undefined}
            onChange={(ai) => set({ ai })}
          />
        )}
        {feed.mail ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="hint min-w-0 flex-1 basis-48">{aboutChoice(feed.mail)}</p>
            <Button
              onClick={() => {
                onClose()
                mailWindow.set({ feed })
              }}
            >
              {t('Choose other emails')}
            </Button>
          </div>
        ) : (
          <FeedAddress feed={feed} onClose={onClose} />
        )}
      </div>
    </Dialog>
  )
}

function FeedAddress({ feed, onClose }: { feed: Feed; onClose: () => void }) {
  const run = useRun()
  const [url, setUrl] = useState(feed.url)
  const [isMoving, setMoving] = useState(false)
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={async (event) => {
        event.preventDefault()
        setMoving(true)
        const moved = await run('feeds.replace', { id: feed.id, url })
        setMoving(false)
        if (moved === false) return
        toast(t('The address is changed'))
        onClose()
      }}
    >
      <Field
        className="flex-1"
        label={t('Address of the feed')}
        value={url}
        spellCheck={false}
        disabled={Boolean(feed.groupId)}
        onChange={(event) => setUrl(event.target.value)}
      />
      {url.trim() !== feed.url && (
        <Button look="solid" type="submit" busy={isMoving} disabled={!url.trim()}>
          {t('Change')}
        </Button>
      )}
    </form>
  )
}
