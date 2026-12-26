import { answerOf, fromAnswer, useAiChoices } from '@flugpost/app/ai'
import { useData, useRun } from '@flugpost/app/data'
import { editedFolder, wantedFolder } from '@flugpost/app/folders'
import { t } from '@flugpost/app/language'
import { problemWith } from '@flugpost/app/languages'
import { useMarkAll } from '@flugpost/app/lists'
import { toast } from '@flugpost/app/toast'
import type { AiChoices, Feed, Folder } from '@flugpost/core'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  CheckCheck,
  Ellipsis,
  House,
  Pencil,
  Trash2,
} from 'lucide-react'
import { useState } from 'react'
import { leadTo, leavePage } from '../app/router.ts'
import { Choices } from '../ui/Choices.tsx'
import {
  Button,
  Checkbox,
  Choice,
  Dialog,
  Field,
  Switch,
  TextArea,
  useDraft,
} from '../ui/index.tsx'
import { Menu, type MenuEntry } from '../ui/menu.tsx'
import { once } from '../ui/once.ts'

/** What AI does in one feed or folder. An empty choice takes the setting from above. */
export function AiOptions({
  value,
  folder,
  onChange,
}: {
  value: AiChoices
  /** What the folder of a feed says. */
  folder?: AiChoices
  /** Answers with false when it could not be saved. */
  onChange: (patch: AiChoices) => unknown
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
        label={t('A short summary for each article')}
        value={answerOf(value.summaries)}
        options={options.summaries}
        onChange={(next) => onChange({ summaries: fromAnswer(next) })}
      />
      <Field
        className="my-1"
        label={t('Translate titles and summaries into')}
        placeholder={options.language || t('Never')}
        maxLength={40}
        {...language}
      />
      <Choice<string>
        label={t('Translate whole articles too')}
        hint={problemWith(value.language || folder?.language || options.language)}
        value={answerOf(value.articles)}
        options={options.articles}
        onChange={(next) => onChange({ articles: fromAnswer(next) })}
      />
      <TextArea
        className="mt-1"
        label={t('Extra instructions')}
        placeholder={t('For example: Always name the version number.')}
        maxLength={2000}
        {...instructions}
      />
    </div>
  )
}

/** What changes the place of a folder among the others. */
function useMoves({ id, name }: Folder): MenuEntry[] {
  const run = useRun()
  const ids = useData('feeds.list').data?.folders.map((folder) => folder.id) ?? []
  const at = ids.indexOf(id)
  const move = (to: number) =>
    run('folders.sort', { ids: ids.toSpliced(at, 1).toSpliced(to, 0, id) })
  const lift = async () => {
    // It leaves the screen with that, so somebody should read where it is.
    if ((await move(0)) !== false) toast(t('{name} is at the top now', { name }))
  }
  return [
    // From the second place, moving up does the same.
    at > 1 && { label: t('Move to the top'), icon: <ArrowUpToLine />, run: () => void lift() },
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
  ]
}

/** What can be done with a folder. Its place can be changed where someone sees the others. */
export function FolderMenu({ folder, canMove }: { folder: Folder; canMove?: boolean }) {
  const { id, name, options, unread } = folder
  const moves = useMoves(folder)
  const run = useRun()
  const { data } = useData('feeds.list')
  const markAll = useMarkAll()
  const show = async () => {
    const home = !options.home
    // The next change of a folder takes the message away, such as when it leaves Home again.
    const of = 'folders.update'
    if ((await run('folders.update', { id, options: { home } })) === false || !home) return
    if (!data?.feeds.some(({ folderId }) => folderId === id))
      return toast(t('{name} appears on Home as soon as it has feeds', { name }), {
        of,
        action: { label: t('Choose feeds'), run: () => editedFolder.set({ id }) },
      })
    toast(t('{name} is on Home', { name }), {
      of,
      action: {
        label: t('Show'),
        run: () => {
          wantedFolder.set(id)
          leadTo({ view: 'home' })
        },
      },
    })
  }
  const remove = async () => {
    const left = await run('folders.remove', { id })
    if (left === false) return
    toast(t('Folder {name} deleted. Its feeds stay.', { name }), {
      undo: () => void run('folders.restore', { id, ...left }),
    })
    leavePage(id)
  }
  return (
    <Menu
      label={t('Options for {name}', { name })}
      trigger={<Ellipsis className="size-5" />}
      items={[
        { label: t('Edit'), icon: <Pencil />, run: () => editedFolder.set({ id }) },
        {
          label: t('Mark all as read'),
          icon: <CheckCheck />,
          disabled: unread === 0,
          run: () => void markAll({ folderId: id }),
        },
        {
          label: t('Show on Home'),
          hint: t('A section with what is unread in it'),
          icon: <House />,
          checked: options.home ?? false,
          run: () => void show(),
        },
        ...(canMove ? moves : []),
        'line',
        {
          label: t('Delete the folder'),
          icon: <Trash2 />,
          danger: true,
          run: () => void remove(),
        },
      ]}
    />
  )
}

/** The same menu on the page of a folder. */
export function FolderTools({ id, canMove }: { id: string; canMove?: boolean }) {
  const { data } = useData('feeds.list')
  const folder = data?.folders.find((folder) => folder.id === id)
  if (!folder) return null
  return <FolderMenu folder={folder} canMove={canMove} />
}

/** Makes a folder or changes one, wherever someone asked for it. */
export function FolderDialog() {
  const now = editedFolder.use()
  const { data } = useData('feeds.list')
  if (!now) return null
  const close = () => editedFolder.set(undefined)
  const folder = data?.folders.find(({ id }) => id === now.id) ?? now.made
  return (
    <Dialog title={folder?.name ?? t('New folder')} open onClose={close} asks={!folder}>
      {folder ? <EditFolder folder={folder} onClose={close} /> : <NewFolder feed={now.feed} />}
    </Dialog>
  )
}

/** `feed` goes into the new folder at once. */
function NewFolder({ feed }: { feed?: string }) {
  const run = useRun()
  const [name, setName] = useState('')
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={once(async () => {
        const created = await run('folders.add', { name })
        if (!created) return
        if (feed) await run('feeds.update', { id: feed, folderId: created.id })
        // Stays open, because an empty folder is of no use yet.
        editedFolder.set({ id: created.id, made: { ...created, name, options: {}, unread: 0 } })
      })}
    >
      <Field
        className="min-w-0 flex-1"
        label={t('Name')}
        placeholder={t('For example Cooking')}
        value={name}
        required
        maxLength={80}
        onChange={(event) => setName(event.target.value)}
      />
      <Button look="solid" type="submit" disabled={!name.trim()}>
        {t('Create')}
      </Button>
    </form>
  )
}

function EditFolder({ folder, onClose }: { folder: Folder; onClose: () => void }) {
  const run = useRun()
  const { data } = useData('feeds.list')
  const [shownAt] = useState(Date.now)
  /**
   * What is in the folder stands above all others, and what is in none above what would leave another one. Nothing moves
   * while someone chooses.
   */
  const [order] = useState(() => {
    const rank = ({ folderId }: Feed) => (folderId === folder.id ? 0 : folderId ? 2 : 1)
    return new Map(data?.feeds.map((feed) => [feed.id, rank(feed)]))
  })
  /** The dialog grows with a new folder, and the second half of a double click would hit what appears there. */
  const isTooSoon = () => Date.now() - shownAt < 500
  const byPlace = (a: Feed, b: Feed) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)
  const name = useDraft(folder.name, (next) =>
    next.trim() ? run('folders.update', { id: folder.id, name: next }) : undefined,
  )
  const set = (options: Folder['options']) =>
    !isTooSoon() && run('folders.update', { id: folder.id, options })
  const move = (id: string, folderId: string | null) =>
    !isTooSoon() && void run('feeds.update', { id, folderId })
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Field label={t('Name')} maxLength={80} {...name} />
      {data && data.feeds.length > 0 && (
        <fieldset className="min-w-0">
          <legend className="font-semibold text-[0.9375rem]">{t('Feeds in it')}</legend>
          <Choices items={data.feeds.toSorted(byPlace)} nameOf={({ title }) => title}>
            {(feed) => (
              <Checkbox
                key={feed.id}
                checked={feed.folderId === folder.id}
                onChange={(isIn) => move(feed.id, isIn ? folder.id : null)}
              >
                <span className="min-w-0 flex-1 truncate">{feed.title}</span>
                {feed.folderId && feed.folderId !== folder.id && (
                  <span className="max-w-[45%] truncate text-muted text-sm">
                    {data.folders.find(({ id }) => id === feed.folderId)?.name}
                  </span>
                )}
              </Checkbox>
            )}
          </Choices>
        </fieldset>
      )}
      <div>
        <Switch
          label={t('Show on Home')}
          hint={t('A section with what is unread in it')}
          checked={folder.options.home ?? false}
          onChange={(home) => set({ home })}
        />
        <Switch
          label={t('Include in notifications')}
          checked={folder.options.notify ?? true}
          onChange={(notify) => set({ notify })}
        />
      </div>
      <AiOptions value={folder.options.ai ?? {}} onChange={(ai) => set({ ai })} />
      <div className="dialog-end">
        <Button look="solid" onClick={() => !isTooSoon() && onClose()}>
          {t('Done')}
        </Button>
      </div>
    </div>
  )
}
