import { messageOf, useClient, useData, useRun } from '@flugpost/app/data'
import { plural, shortTime, t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { AiChoices, Feed, FeedCandidate, Folder } from '@flugpost/core'
import {
  CircleAlert,
  Download,
  Ellipsis,
  FolderPlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { useState } from 'react'
import { navigate, pathOf } from '../app/router.ts'
import { play } from '../app/sound.ts'
import { useRefresh } from '../reading/List.tsx'
import { FeedIcon } from '../reading/Tree.tsx'
import {
  Button,
  Choice,
  cx,
  Dialog,
  Empty,
  Field,
  Loading,
  Menu,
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
import { Discover } from './Discover.tsx'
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
        {now === 'yours' && <YourFeeds />}
        {now === 'discover' && <Discover />}
        {now === 'statistics' && <Statistics />}
      </div>
    </div>
  )
}

/** Adds a feed by the address of a feed or a website. When a site offers several, the person chooses. */
export function AddFeed({
  folderId,
  onAdded,
}: {
  folderId?: string
  onAdded?: (id: string) => void
}) {
  const run = useRun()
  const client = useClient()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState<FeedCandidate[]>()
  const [problem, setProblem] = useState('')

  const add = async (feed: FeedCandidate) => {
    setBusy(true)
    const result = await run('feeds.add', { url: feed.url, title: feed.title, folderId })
    setBusy(false)
    if (!result) return
    play('save')
    setUrl('')
    setFound(undefined)
    toast(
      result.isNew ? t('{name} added', { name: feed.title }) : t('You already read this feed'),
      {
        action: { label: t('Open'), run: () => navigate({ view: 'feed', id: result.id }) },
      },
    )
    onAdded?.(result.id)
  }

  const find = async () => {
    setProblem('')
    setFound(undefined)
    setBusy(true)
    try {
      const { feeds } = await client.call('feeds.find', { url })
      const [first] = feeds
      if (!first) setProblem(t('This website does not offer a feed.'))
      else if (feeds.length === 1) await add(first)
      else setFound(feeds)
    } catch (error) {
      setProblem(messageOf(error))
    }
    setBusy(false)
  }

  return (
    <div className="grid gap-3">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (url.trim()) void find()
        }}
      >
        <input
          className="input"
          aria-label={t('Address of a website or feed')}
          placeholder={t('Address of a website or feed')}
          inputMode="url"
          autoCapitalize="none"
          spellCheck={false}
          value={url}
          aria-invalid={Boolean(problem)}
          onChange={(event) => {
            setUrl(event.target.value)
            setProblem('')
          }}
        />
        <Button look="solid" type="submit" busy={busy && !found} disabled={!url.trim()}>
          {!busy && <Plus className="size-4" />}
          {t('Add')}
        </Button>
      </form>
      {problem && (
        <p role="alert" className="flex items-start gap-2 text-[0.9375rem] text-alert">
          <CircleAlert className="mt-0.5 size-4 flex-none" /> {problem}
        </p>
      )}
      {found && (
        <div className="rounded-ui border border-line">
          <p className="px-4 pt-3 pb-1 font-semibold text-[0.9375rem]">
            {t('This website has several feeds')}
          </p>
          {found.map((feed) => (
            <div
              key={feed.url}
              className="flex items-center gap-3 border-line px-4 py-2.5 not-first:border-t"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{feed.title}</div>
                <div className="truncate text-muted text-sm">{feed.url}</div>
              </div>
              <Button small disabled={busy} onClick={() => void add(feed)}>
                {t('Add')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function useOpml() {
  const run = useRun()
  return {
    async load() {
      const opml = await pickFile('.opml,.xml,text/xml,application/xml')
      if (!opml) return
      const result = await run('feeds.import', { opml })
      if (!result) return
      toast(
        result.skipped > 0
          ? t('{added} feeds added, {skipped} were already there', result)
          : plural(result.added, '{n} feed added', '{n} feeds added'),
      )
      void run('feeds.refresh', {})
      return result
    },
    async save() {
      const result = await run('feeds.export', {})
      if (result) saveFile('flugpost-feeds.opml', result.opml, 'text/x-opml')
    },
  }
}

function YourFeeds() {
  const { data, error } = useData('feeds.list')
  const run = useRun()
  const opml = useOpml()
  const refresh = useRefresh()
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState<Feed>()
  const [folder, setFolder] = useState<Folder | 'new'>()
  const [dialog, confirm] = useConfirm()
  if (error) return <Problem error={error} />
  if (!data) return <Loading />

  const words = filter.trim().toLowerCase()
  const matches = data.feeds.filter(({ title, url }) =>
    `${title} ${url}`.toLowerCase().includes(words),
  )
  const broken = data.feeds.filter(({ error }) => error)

  const remove = async (feed: Feed) => {
    const result = await run('feeds.remove', { id: feed.id })
    if (result !== false)
      toast(t('{name} removed', { name: feed.title }), {
        undo: () => void run('feeds.restore', { id: feed.id }),
      })
  }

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
    <div className="grid gap-7">
      <AddFeed />
      {data.feeds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-48 flex-1">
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
        <p className="flex items-start gap-2 rounded-ui bg-alert-fill px-4 py-3 text-[0.9375rem] text-on-alert-fill">
          <CircleAlert className="mt-0.5 size-4 flex-none" />
          {plural(broken.length, '{n} feed could not be loaded.', '{n} feeds could not be loaded.')}{' '}
          {broken
            .map(({ title }) => title)
            .slice(0, 3)
            .join(', ')}
        </p>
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
        if (words && feeds.length === 0) return null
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
          onClose={() => setFolder(undefined)}
        />
      )}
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
  const { data: ai } = useData('ai.state')
  const { data: settings } = useData('settings.get')
  const language = useDraft(value.language ?? '', (next) => onChange({ language: next || null }))
  const instructions = useDraft(value.instructions ?? '', (next) =>
    onChange({ instructions: next || null }),
  )
  if (!ai?.ready.texts) return null
  const titles = { never: t('Never'), clickbait: t('Only clickbait'), always: t('Always') }
  const usual = settings?.ai.titles ?? 'clickbait'
  return (
    <div>
      <h3 className="mt-2 font-semibold text-ai text-sm">{t('AI')}</h3>
      <Choice<string>
        label={t('Rewrite titles')}
        value={value.titles ?? ''}
        options={[
          ['', t('As usual ({value})', { value: titles[usual].toLowerCase() })],
          ['never', titles.never],
          ['clickbait', titles.clickbait],
          ['always', titles.always],
        ]}
        onChange={(next) => onChange({ titles: (next || null) as AiChoices['titles'] })}
      />
      <Choice<string>
        label={t('Write summaries')}
        value={
          value.summaries === undefined || value.summaries === null
            ? ''
            : value.summaries
              ? 'yes'
              : 'no'
        }
        options={[
          ['', t('As usual ({value})', { value: settings?.ai.summaries ? t('yes') : t('no') })],
          ['yes', t('Yes')],
          ['no', t('No')],
        ]}
        onChange={(next) => onChange({ summaries: next === '' ? null : next === 'yes' })}
      />
      <Field
        className="mt-3"
        label={t('Rewrite other languages into')}
        placeholder={settings?.ai.language || t('Never')}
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
            label={t('Load full articles')}
            hint={t('For feeds that only send the first lines')}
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
        <p className="break-all text-muted text-sm">{feed.url}</p>
      </div>
    </Dialog>
  )
}

function EditFolder({ folder, onClose }: { folder?: Folder; onClose: () => void }) {
  const run = useRun()
  const [name, setName] = useState(folder?.name ?? '')
  const set = (options: Folder['options']) =>
    folder && void run('folders.update', { id: folder.id, options })
  return (
    <Dialog title={folder ? folder.name : t('New folder')} open onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault()
          const result = folder
            ? await run('folders.update', { id: folder.id, name })
            : await run('folders.add', { name })
          if (result !== false) onClose()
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
