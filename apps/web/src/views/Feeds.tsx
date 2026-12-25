import { messageOf, useClient, useData, useRun } from '@flugpost/app/data'
import {
  isAddress,
  languageFrom,
  useAddFeed,
  useBringBack,
  useOpml,
  useSetAside,
  useUnsubscribe,
} from '@flugpost/app/feeds'
import { editedFolder } from '@flugpost/app/folders'
import { t } from '@flugpost/app/language'
import { useMarkAll, useRefresh } from '@flugpost/app/lists'
import { aboutChoice, isMailAddress, mailWindow } from '@flugpost/app/mail'
import { toast } from '@flugpost/app/toast'
import type { Feed, Folder } from '@flugpost/core'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  CheckCheck,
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
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { siteOffer } from '../app/arrivals.ts'
import { cameBack, leavePage, navigate, pathOf } from '../app/router.ts'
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
import { Found, NewsAbout, openFeed, ServicesFor, Trouble } from './Sources.tsx'
import { Statistics } from './Statistics.tsx'

type Tab = 'yours' | 'discover' | 'statistics'

export function Feeds({ tab = 'yours' }: { tab?: string }) {
  const now: Tab = tab === 'discover' || tab === 'statistics' ? tab : 'yours'
  const page = useRef<HTMLDivElement>(null)
  // Whoever goes back is brought to their old place after this.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tabs share one page, and each starts at its top
  useLayoutEffect(() => {
    page.current?.scrollTo(0, 0)
  }, [now])
  return (
    <div ref={page} className="page">
      <div className="page-inner panel page-panel">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="head text-3xl">{t('Feeds')}</h1>
          <Segments<Tab>
            label={t('Feeds')}
            className="segments-tabs"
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
          // The first screen has no window for a mailbox yet.
          if (isMailAddress(text) && !stay)
            mailWindow.set({ address: text.trim(), isConnecting: true })
          else void find()
        }}
      >
        <input
          className="input"
          aria-label={t('Website or feed')}
          placeholder={t('Name or website')}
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
      {(problem || finder.found?.[0]?.isAbout) && !isAddress(text) && !text.includes('@') && (
        <NewsAbout
          finder={finder}
          language={languageFrom(navigator.languages)}
          open={stay ? undefined : openFeed}
        />
      )}
    </div>
  )
}

export const useOpmlFiles = () =>
  useOpml(
    () => pickFile('.opml,.xml,text/xml,application/xml'),
    (name, text) => saveFile(name, text, 'text/x-opml'),
  )

/** What the list was filtered for. Whoever comes back from one of its feeds finds the same list. */
let lastFilter = ''

function YourFeeds({ isNew }: { isNew: boolean }) {
  const { data, error, refetch } = useData('feeds.list')
  const opml = useOpmlFiles()
  const packages = usePackageFile()
  const [filter, setFilter] = useState(() => (cameBack() ? lastFilter : ''))
  lastFilter = filter
  const [editing, setEditing] = useState<Feed>()
  const [looking, setLooking] = useState<Feed>()
  const bringBack = useBringBack()
  // Emails have no address that could be a new one.
  const look = (feed: Feed) => (feed.mail ? void bringBack(feed) : setLooking(feed))
  if (error) return <Problem error={error} retry={() => void refetch()} />
  if (!data) return <Loading />

  const words = filter.trim().toLowerCase()
  const isMatch = (text: string) => text.toLowerCase().includes(words)
  const matching = (feeds: Feed[]) => feeds.filter(({ title, url }) => isMatch(`${title} ${url}`))
  // Asked once and not again for each folder, because there can be thousands.
  const inside = Map.groupBy(data.feeds, ({ folderId }) => folderId)
  const ids = data.folders.map(({ id }) => id)
  const folders = data.folders
    .map((folder, at) => {
      const feeds = inside.get(folder.id) ?? []
      // The name of a folder finds everything in it.
      const isFound = isMatch(folder.name)
      return { folder, at, isFound, feeds: isFound ? feeds : matching(feeds) }
    })
    .filter(({ feeds, isFound }) => isFound || feeds.length > 0)
  const rest = matching(inside.get(null) ?? [])
  // What the app kept from the time before there was such a list does not have it.
  const aside = matching(data.aside ?? [])
  const row = (feed: Feed) => (
    <FeedRow key={feed.id} feed={feed} onEdit={() => setEditing(feed)} onLook={() => look(feed)} />
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-7">
      <AddFeed focus={isNew} />
      {data.feeds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            className="min-w-20"
            label={t('Filter your feeds')}
            placeholder={t('Filter')}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
          <div className="flex gap-2">
            <Button onClick={() => editedFolder.set({})}>
              <FolderPlus className="size-4 max-sm:hidden" /> {t('New folder')}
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
                  hint: t('From another reader, as an OPML file'),
                  icon: <Upload />,
                  run: () => void opml.load(),
                },
                {
                  label: t('Export feeds'),
                  hint: t('For another reader, as an OPML file'),
                  icon: <Download />,
                  run: () => void opml.save(),
                },
                'line',
                {
                  label: t('Follow the packages of a project'),
                  hint: t('For developers: package.json, SBOM …'),
                  icon: <PackagePlus />,
                  run: () => void packages.load(),
                },
              ]}
            />
          </div>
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
      {folders.map(({ folder, at, feeds }) => (
        <section key={folder.id}>
          <FolderHead folder={folder} at={at} ids={ids} />
          {feeds.length > 0 ? (
            feeds.map(row)
          ) : (
            <p className="py-3 text-muted text-sm">
              {t('This folder is empty.')}{' '}
              {data.feeds.length > 0 && (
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
      ))}
      {rest.length > 0 && (
        <section>
          {data.folders.length > 0 && (
            <h2 className="head border-line border-b pb-2.5 text-xl">{t('Without a folder')}</h2>
          )}
          {rest.map(row)}
        </section>
      )}
      <AsideFeeds feeds={aside} onLook={look} />
      {words && folders.length + rest.length + aside.length === 0 && (
        <p className="text-muted">
          {t('No feed of this name. Add it above or look under Discover.')}
        </p>
      )}
      {looking && (
        <NewAddress
          feed={looking}
          // A website may answer when the window of another feed is open already.
          onClose={() => setLooking((now) => (now === looking ? undefined : now))}
        />
      )}
      {editing && (
        <EditFeed
          feed={data.feeds.find(({ id }) => id === editing.id) ?? editing}
          folders={data.folders}
          onClose={() => setEditing((now) => (now === editing ? undefined : now))}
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
  /** Checks it in the way of the list that stands below. */
  onCheck?: () => void
  /** After it was removed or set aside. */
  onGone?: () => void
}

function FeedMenu({ feed, onEdit, onLook, onCheck, onGone }: FeedActions) {
  const refresh = useRefresh()
  const check = onCheck ?? (() => void refresh(feed.id))
  const remove = useUnsubscribe()
  const setAside = useSetAside()
  const markAll = useMarkAll()
  return (
    <Menu
      label={t('Options for {name}', { name: feed.title })}
      trigger={<Ellipsis className="size-5" />}
      items={[
        { label: t('Edit'), icon: <Pencil />, run: onEdit },
        {
          label: t('Mark all as read'),
          icon: <CheckCheck />,
          disabled: feed.unread === 0,
          run: () => void markAll({ feedId: feed.id }),
        },
        { label: t('Check now'), icon: <RefreshCw />, run: check },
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
export function FeedTools({ id, onCheck }: { id: string; onCheck?: () => void }) {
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
        onCheck={onCheck}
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
    <div className="feed-row whole-line">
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

/** `at` is its place in `ids`, which has all folders, also those that the filter hides. */
function FolderHead({ folder, at, ids }: { folder: Folder; at: number; ids: string[] }) {
  const run = useRun()
  const { id, name } = folder
  const move = (to: number) =>
    run('folders.sort', { ids: ids.toSpliced(at, 1).toSpliced(to, 0, id) })
  const lift = async () => {
    // It leaves the screen with that, so somebody should read where it is.
    if ((await move(0)) !== false) toast(t('{name} is at the top now', { name }))
  }
  return (
    <div className="whole-line flex items-center gap-2 border-line border-b pb-1.5">
      <h2 className="head min-w-0 flex-1 wrap-anywhere text-xl">
        <a href={pathOf({ view: 'folder', id })} className="hover:underline">
          {name}
        </a>
      </h2>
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
            disabled: at === ids.length - 1,
            run: () => void move(at + 1),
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
  const [url, setUrl] = useState(feed.url)
  const title = useDraft(feed.title, (next) => run('feeds.update', { id: feed.id, title: next }))
  const set = (options: Feed['options']) => run('feeds.update', { id: feed.id, options })
  const inherited = folders.find(({ id }) => id === feed.folderId)?.options
  return (
    <Dialog title={feed.title} open onClose={onClose}>
      <div className="grid gap-4">
        <Field
          label={t('Name')}
          hint={!feed.mail && t('Leave it empty for the name that the publisher chose.')}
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
              hint={t('Otherwise only when the feed sends just the beginning')}
              checked={feed.options.fullText ?? false}
              onChange={(fullText) => set({ fullText })}
            />
          )}
          <Switch
            label={t('Include in notifications')}
            checked={feed.options.notify ?? inherited?.notify ?? true}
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
            folder={inherited?.ai ?? undefined}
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
          <FeedAddress feed={feed} url={url} onChange={setUrl} onClose={onClose} />
        )}
        {/* A new address waits for its own button. */}
        <div className={cx('dialog-end', url.trim() !== feed.url && 'invisible')}>
          <Button look="solid" onClick={onClose}>
            {t('Done')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

function FeedAddress({
  feed,
  url,
  onChange,
  onClose,
}: {
  feed: Feed
  url: string
  onChange: (url: string) => void
  onClose: () => void
}) {
  const client = useClient()
  const [isMoving, setMoving] = useState(false)
  const [problem, setProblem] = useState('')
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (event) => {
        event.preventDefault()
        setMoving(true)
        const moved = await client
          .call('feeds.replace', { id: feed.id, url })
          .catch((error) => setProblem(messageOf(error)))
        setMoving(false)
        if (!moved) return
        toast(t('The address is changed'))
        onClose()
        leavePage(feed.id, moved.id)
      }}
    >
      <Field
        className="min-w-[min(13rem,100%)] flex-1"
        label={t('Address of the feed')}
        value={url}
        spellCheck={false}
        disabled={Boolean(feed.groupId)}
        aria-invalid={Boolean(problem)}
        onChange={(event) => {
          setProblem('')
          onChange(event.target.value)
        }}
      />
      {url.trim() !== feed.url && (
        <Button look="solid" type="submit" busy={isMoving} disabled={!url.trim()}>
          {t('Change')}
        </Button>
      )}
      {/* The field is at the end of the window, where a short message would cover it. */}
      {problem && <Trouble text={problem} />}
    </form>
  )
}
