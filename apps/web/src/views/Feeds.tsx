import { answerOf, fromAnswer, useAiChoices } from '@flugpost/app/ai'
import { useData, useRun } from '@flugpost/app/data'
import { useAddFeed, useOpml, useUnsubscribe } from '@flugpost/app/feeds'
import { plural, shortTime, t } from '@flugpost/app/language'
import { useRefresh } from '@flugpost/app/lists'
import { toast } from '@flugpost/app/toast'
import type { AiChoices, Feed, Folder } from '@flugpost/core'
import {
  ArrowDown,
  ArrowUp,
  CircleAlert,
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
  Choice,
  cx,
  Dialog,
  Empty,
  Field,
  Loading,
  Problem,
  pickFile,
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
import { PackagesDialog, usePackageFile } from './Packages.tsx'
import { Found } from './Sources.tsx'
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

const openFeed = (id: string) => navigate({ view: 'feed', id })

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
          placeholder={t('Website or r/community')}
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
  const refresh = useRefresh()
  const remove = useUnsubscribe()
  const [filter, setFilter] = useState('')
  const [onlyBroken, setOnlyBroken] = useState(false)
  const [editing, setEditing] = useState<Feed>()
  const [folder, setFolder] = useState<Folder | 'new'>()
  const [dialog, confirm] = useConfirm()
  if (error) return <Problem error={error} />
  if (!data) return <Loading />

  const sort = (id: string, step: -1 | 1) => {
    const ids = data.folders.map((folder) => folder.id)
    const at = ids.indexOf(id)
    ids.splice(at + step, 0, ...ids.splice(at, 1))
    return run('folders.sort', { ids })
  }

  const words = filter.trim().toLowerCase()
  const broken = data.feeds.filter(({ error }) => error)
  const matches = data.feeds.filter(
    ({ title, url, error }) =>
      `${title} ${url}`.toLowerCase().includes(words) &&
      (error || !onlyBroken || broken.length === 0),
  )

  const row = (feed: Feed) => (
    <div key={feed.id} className="feed-row">
      <FeedIcon feed={feed} className="!size-5" />
      <div className="min-w-0 flex-1">
        <a
          href={pathOf({ view: 'feed', id: feed.id })}
          className="block truncate font-medium hover:underline"
        >
          {feed.title}
        </a>
        <div className={cx('truncate text-sm', feed.error ? 'text-alert' : 'text-muted')}>
          {feed.error ??
            (feed.lastArticleAt
              ? t('Last article {time}', { time: shortTime(feed.lastArticleAt) })
              : t('No articles yet'))}
        </div>
      </div>
      <span className="text-muted text-sm tabular-nums">{feed.unread > 0 && feed.unread}</span>
      <Menu
        label={t('Options for {name}', { name: feed.title })}
        trigger={<Ellipsis className="size-5" />}
        items={[
          { label: t('Edit'), icon: <Pencil />, run: () => setEditing(feed) },
          { label: t('Check now'), icon: <RefreshCw />, run: () => void refresh(feed.id) },
          'line',
          {
            label: t('Unsubscribe'),
            icon: <Trash2 />,
            danger: true,
            disabled: Boolean(feed.groupId),
            hint: feed.groupId ? t('Assigned by your administrator') : undefined,
            run: () => void remove(feed),
          },
        ]}
      />
    </div>
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-7">
      <AddFeed focus={isNew} />
      {data.feeds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-40 flex-1">
            <Search
              aria-hidden
              className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
            />
            <input
              className="input !ps-9"
              aria-label={t('Filter your feeds')}
              placeholder={t('Filter your feeds')}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </label>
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
      {broken.length > 0 && !words && (
        <div className="rounded-ui bg-alert-fill px-4 py-3 text-[0.9375rem] text-on-alert-fill">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="flex flex-1 basis-56 items-start gap-2">
              <CircleAlert className="mt-0.5 size-4 flex-none" />
              {plural(
                broken.length,
                '{n} feed could not be loaded.',
                '{n} feeds could not be loaded.',
              )}
            </p>
            <Button small onClick={() => setOnlyBroken(!onlyBroken)}>
              {t(onlyBroken ? 'Show all feeds' : 'Show them')}
            </Button>
            <Button small onClick={() => void refresh()}>
              {t('Try again')}
            </Button>
            {onlyBroken && (
              <Button small onClick={() => void remove(...broken.filter((feed) => !feed.groupId))}>
                {t('Unsubscribe from all')}
              </Button>
            )}
          </div>
        </div>
      )}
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
        if ((words || onlyBroken) && feeds.length === 0) return null
        return (
          <section key={entry.id}>
            <div className="flex items-center gap-2 border-line border-b pb-1.5">
              <h2 className="head flex-1 text-xl">
                <a href={pathOf({ view: 'folder', id: entry.id })} className="hover:underline">
                  {entry.name}
                </a>
              </h2>
              <Menu
                label={t('Options for {name}', { name: entry.name })}
                trigger={<Ellipsis className="size-5" />}
                items={[
                  { label: t('Edit'), icon: <Pencil />, run: () => setFolder(entry) },
                  {
                    label: t('Move up'),
                    icon: <ArrowUp />,
                    disabled: entry.id === data.folders[0]?.id,
                    run: () => void sort(entry.id, -1),
                  },
                  {
                    label: t('Move down'),
                    icon: <ArrowDown />,
                    disabled: entry.id === data.folders.at(-1)?.id,
                    run: () => void sort(entry.id, 1),
                  },
                  {
                    label: t('Delete the folder'),
                    icon: <Trash2 />,
                    danger: true,
                    run: async () => {
                      const yes = await confirm({
                        title: t('Delete the folder {name}?', { name: entry.name }),
                        text: t('Its feeds stay. They move out of the folder.'),
                        action: t('Delete the folder'),
                      })
                      if (yes) await run('folders.remove', { id: entry.id })
                    },
                  },
                ]}
              />
            </div>
            {feeds.length > 0 ? (
              feeds.map(row)
            ) : (
              <p className="py-3 text-muted text-sm">{t('This folder is empty.')}</p>
            )}
          </section>
        )
      })}
      {(() => {
        const rest = matches.filter(({ folderId }) => !folderId)
        if (rest.length === 0) return null
        return (
          <section>
            {data.folders.length > 0 && (
              <h2 className="head border-line border-b pb-2.5 text-xl">{t('Without a folder')}</h2>
            )}
            {rest.map(row)}
          </section>
        )
      })()}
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
                <label key={feed.id} className="flex items-center gap-2.5 py-0.5 text-[0.9375rem]">
                  <input
                    type="checkbox"
                    className="size-4 accent-accent"
                    checked={feed.folderId === folder.id}
                    onChange={(event) =>
                      void run('feeds.update', {
                        id: feed.id,
                        folderId: event.target.checked ? folder.id : null,
                      })
                    }
                  />
                  <span className="min-w-0 flex-1 truncate">{feed.title}</span>
                  {feed.folderId && feed.folderId !== folder.id && (
                    <span className="flex-none text-muted text-sm">
                      {data.folders.find(({ id }) => id === feed.folderId)?.name}
                    </span>
                  )}
                </label>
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
