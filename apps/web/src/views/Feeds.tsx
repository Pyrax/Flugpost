import { answerOf, fromAnswer, useAiChoices } from '@flugpost/app/ai'
import { useData, useRun } from '@flugpost/app/data'
import { useAddFeed, useOpml, useSetAside, useUnsubscribe } from '@flugpost/app/feeds'
import { t } from '@flugpost/app/language'
import { useRefresh } from '@flugpost/app/lists'
import { toast } from '@flugpost/app/toast'
import type { AiChoices, Feed, Folder } from '@flugpost/core'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Download,
  Ellipsis,
  FolderPlus,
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
import { navigate, pathOf } from '../app/router.ts'
import { FeedIcon } from '../reading/Tree.tsx'
import {
  Button,
  Checkbox,
  Choice,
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
  TextArea,
  useConfirm,
  useDraft,
} from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { Discover } from './Discover.tsx'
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
  const { data, error } = useData('feeds.list')
  const run = useRun()
  const opml = useOpmlFiles()
  const packages = usePackageFile()
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState<Feed>()
  const [looking, setLooking] = useState<Feed>()
  const [folder, setFolder] = useState<Folder | 'new'>()
  const [dialog, confirm] = useConfirm()
  if (error) return <Problem error={error} />
  if (!data) return <Loading />

  const removeFolder = async ({ id, name }: Folder) => {
    const yes = await confirm({
      title: t('Delete the folder {name}?', { name }),
      text: t('Its feeds stay. They move out of the folder.'),
      action: t('Delete the folder'),
    })
    if (yes) await run('folders.remove', { id })
  }

  const words = filter.trim().toLowerCase()
  const matching = (feeds: Feed[]) =>
    feeds.filter(({ title, url }) => `${title} ${url}`.toLowerCase().includes(words))
  const matches = matching(data.feeds)
  const rest = matches.filter(({ folderId }) => !folderId)
  const row = (feed: Feed) => (
    <FeedRow
      key={feed.id}
      feed={feed}
      onEdit={() => setEditing(feed)}
      onLook={() => setLooking(feed)}
    />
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
          <Button onClick={() => setFolder('new')}>
            <FolderPlus className="size-4" /> {t('New folder')}
          </Button>
          <Menu
            label={t('Import and export')}
            className="button button-line"
            trigger={<Ellipsis className="size-5" />}
            items={[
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
            <FolderHead
              folder={entry}
              folders={data.folders}
              onEdit={() => setFolder(entry)}
              onRemove={() => void removeFolder(entry)}
            />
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
      <AsideFeeds feeds={matching(data.aside ?? [])} onLook={setLooking} />
      {looking && <NewAddress feed={looking} onClose={() => setLooking(undefined)} />}
      {editing && (
        <EditFeed
          feed={data.feeds.find(({ id }) => id === editing.id) ?? editing}
          folders={data.folders}
          onClose={() => setEditing(undefined)}
        />
      )}
      {folder && (
        <EditFolder
          folder={
            folder === 'new'
              ? undefined
              : (data.folders.find(({ id }) => id === folder.id) ?? folder)
          }
          onCreated={setFolder}
          onClose={() => setFolder(undefined)}
        />
      )}
      <PackagesDialog packages={packages} />
      {dialog}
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
        Boolean(feed.error && !feed.groupId) && {
          label: t('Look for a new address'),
          icon: <Search />,
          run: onLook,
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
        onGone={() => navigate({ view: 'home' }, { replace: true })}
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

function FolderHead({
  folder: { id, name },
  folders,
  onEdit,
  onRemove,
}: {
  folder: Folder
  folders: Folder[]
  onEdit: () => void
  onRemove: () => void
}) {
  const run = useRun()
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
      <Menu
        label={t('Options for {name}', { name })}
        trigger={<Ellipsis className="size-5" />}
        items={[
          { label: t('Edit'), icon: <Pencil />, run: onEdit },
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
          { label: t('Delete the folder'), icon: <Trash2 />, danger: true, run: onRemove },
        ]}
      />
    </div>
  )
}

/** What AI does in one feed or folder. An empty choice takes the setting from above. */
function AiOptions({
  value,
  onChange,
}: {
  value: AiChoices
  onChange: (patch: AiChoices) => void
}) {
  const options = useAiChoices()
  const language = useDraft(value.language ?? '', (next) => onChange({ language: next || null }))
  const instructions = useDraft(value.instructions ?? '', (next) =>
    onChange({ instructions: next || null }),
  )
  if (!options) return null
  return (
    <div>
      <h3 className="mt-2 font-semibold text-ai text-sm">{t('AI')}</h3>
      <Choice<string>
        label={t('Rewrite titles')}
        value={value.titles ?? ''}
        options={options.titles}
        onChange={(next) => onChange({ titles: (next || null) as AiChoices['titles'] })}
      />
      <Choice<string>
        label={t('Write summaries')}
        value={answerOf(value.summaries)}
        options={options.summaries}
        onChange={(next) => onChange({ summaries: fromAnswer(next) })}
      />
      <Field
        className="mt-3"
        label={t('Rewrite other languages into')}
        placeholder={options.language || t('Never')}
        {...language}
      />
      <TextArea
        className="mt-3"
        label={t('Extra instructions')}
        placeholder={t('For example: Always name the version number.')}
        {...instructions}
      />
    </div>
  )
}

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
  const [isMoving, setMoving] = useState(false)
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
          hint={t('Empty brings back the name of the publisher.')}
          {...title}
        />
        <div className="field">
          <label htmlFor="feed-folder">{t('Folder')}</label>
          <Select
            id="feed-folder"
            value={feed.folderId ?? ''}
            onChange={(event) =>
              void run('feeds.update', { id: feed.id, folderId: event.target.value || null })
            }
          >
            <option value="">{t('No folder')}</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Switch
            label={t('Always load whole articles')}
            hint={t('Not only when the feed sends a teaser')}
            checked={feed.options.fullText ?? false}
            onChange={(fullText) => set({ fullText })}
          />
          <Switch
            label={t('Include in notifications')}
            checked={feed.options.notify ?? true}
            onChange={(notify) => set({ notify })}
          />
        </div>
        <AiOptions value={feed.options.ai ?? {}} onChange={(ai) => set({ ai })} />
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
      </div>
    </Dialog>
  )
}

function EditFolder({
  folder,
  onCreated,
  onClose,
}: {
  folder?: Folder
  onCreated: (folder: Folder) => void
  onClose: () => void
}) {
  const run = useRun()
  const { data } = useData('feeds.list')
  const [name, setName] = useState(folder?.name ?? '')
  const set = (options: Folder['options']) =>
    folder && void run('folders.update', { id: folder.id, options })
  return (
    <Dialog title={folder ? folder.name : t('New folder')} open onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (folder) {
            if ((await run('folders.update', { id: folder.id, name })) !== false) onClose()
            return
          }
          const created = await run('folders.add', { name })
          // Stays open, because an empty folder is of no use yet.
          if (created) onCreated({ id: created.id, name, options: {}, unread: 0 })
        }}
      >
        <div className="flex items-end gap-2">
          <Field
            className="flex-1"
            label={t('Name')}
            value={name}
            required
            onChange={(event) => setName(event.target.value)}
          />
          <Button look="solid" type="submit" disabled={!name.trim() || name === folder?.name}>
            {t(folder ? 'Rename' : 'Create')}
          </Button>
        </div>
        {folder && data && (
          <fieldset>
            <legend className="mb-2 font-semibold text-[0.9375rem]">{t('Feeds in it')}</legend>
            <div className="grid max-h-56 gap-1 overflow-y-auto rounded-ui border border-line p-3">
              {data.feeds.map((feed) => (
                <Checkbox
                  key={feed.id}
                  checked={feed.folderId === folder.id}
                  onChange={(isIn) =>
                    void run('feeds.update', { id: feed.id, folderId: isIn ? folder.id : null })
                  }
                >
                  <span className="min-w-0 flex-1 truncate">{feed.title}</span>
                  {feed.folderId && feed.folderId !== folder.id && (
                    <span className="flex-none text-muted text-sm">
                      {data.folders.find(({ id }) => id === feed.folderId)?.name}
                    </span>
                  )}
                </Checkbox>
              ))}
            </div>
          </fieldset>
        )}
      </form>
      {folder && (
        <div>
          <Switch
            label={t('Include in notifications')}
            checked={folder.options.notify ?? true}
            onChange={(notify) => set({ notify })}
          />
          <AiOptions value={folder.options.ai ?? {}} onChange={(ai) => set({ ai })} />
        </div>
      )}
    </Dialog>
  )
}
