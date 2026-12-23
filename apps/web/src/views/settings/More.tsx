import { useClient, useData, useRun } from '@flugpost/app/data'
import { longTime, shortTime, t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Manifest, Output } from '@flugpost/core'
import { Copy, FolderOpen, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { saveToBrowserFolder, useBrowserFolder } from '../../app/folder.ts'
import { platform } from '../../app/platform.ts'
import {
  Button,
  Dialog,
  Field,
  IconButton,
  Loading,
  pickFile,
  Switch,
  saveFile,
  useConfirm,
  useDraft,
} from '../../ui/index.tsx'
import { useOpml } from '../Feeds.tsx'
import { Section, useSettings } from './parts.tsx'

/** A list of short words, such as topics or tags. Enter or a comma adds one. */
function Words({
  label,
  hint,
  value,
  placeholder,
  onChange,
}: {
  label: string
  hint?: ReactNode
  value: string[]
  placeholder?: string
  onChange: (next: string[]) => void
}) {
  const [text, setText] = useState('')
  const add = () => {
    const words = text
      .split(',')
      .map((word) => word.trim())
      .filter((word) => word && !value.includes(word))
    if (words.length > 0) onChange([...value, ...words])
    setText('')
  }
  return (
    <div className="field py-3">
      <span className="font-semibold text-[0.9375rem]">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {value.map((word) => (
          <span
            key={word}
            className="inline-flex items-center rounded-ui bg-raised ps-3 text-[0.9375rem]"
          >
            {word}
            <button
              type="button"
              aria-label={t('Remove {name}', { name: word })}
              className="grid size-8 place-items-center"
              onClick={() => onChange(value.filter((entry) => entry !== word))}
            >
              <X className="size-3.5" />
            </button>
          </span>
        ))}
        <input
          className="input !w-52"
          aria-label={label}
          placeholder={placeholder}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={add}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ',') return
            event.preventDefault()
            add()
          }}
        />
      </div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  )
}

export function SummarySettings() {
  const { settings, set } = useSettings()
  if (!settings) return null
  const { digests } = settings
  return (
    <Section
      title={t('Written on a schedule')}
      about={t(
        'They compare what the outlets say, with links to every article. Without an AI you get the most reported stories as a list.',
      )}
    >
      <Switch
        label={t('Every day')}
        checked={digests.daily}
        onChange={(daily) => void set({ digests: { daily } })}
      />
      <Switch
        label={t('Every week')}
        hint={t('On Mondays')}
        checked={digests.weekly}
        onChange={(weekly) => void set({ digests: { weekly } })}
      />
      <Switch
        label={t('Every month')}
        hint={t('On the first day')}
        checked={digests.monthly}
        onChange={(monthly) => void set({ digests: { monthly } })}
      />
      <div className="setting">
        <label htmlFor="summary-time">{t('Ready at')}</label>
        <input
          id="summary-time"
          type="time"
          className="input !w-auto"
          value={digests.at}
          onChange={(event) =>
            event.target.value && void set({ digests: { at: event.target.value } })
          }
        />
      </div>
      <Switch
        label={t('Tell me when one is ready')}
        checked={digests.notify}
        onChange={(notify) => void set({ digests: { notify } })}
      />
      <Words
        label={t('Topics')}
        hint={t('Each topic gets its own daily summary when something about it arrived.')}
        placeholder={t('Add a topic')}
        value={digests.topics}
        onChange={(topics) => void set({ digests: { topics } })}
      />
    </Section>
  )
}

export function MarkdownSettings() {
  const { settings, set } = useSettings()
  const { data: me } = useData('accounts.me')
  const { data: state } = useData('markdown.state')
  const folder = useDraft(
    settings?.markdown.folder ?? '',
    (next) => void set({ markdown: { folder: next } }),
  )
  const vault = useDraft(
    settings?.markdown.vault ?? '',
    (next) => void set({ markdown: { vault: next } }),
  )
  const webhook = useDraft(
    settings?.markdown.webhook ?? '',
    (next) => void set({ markdown: { webhook: next } }),
  )
  if (!settings || !me) return <Loading />
  const { markdown } = settings
  const pick = platform().pickFolder
  return (
    <>
      <Section
        title={t('Save as Markdown files')}
        about={t(
          'Bookmarks, notes and summaries become plain files with title, source, date and tags at the top. Obsidian and other programs read them directly.',
        )}
      >
        {me.can.folder && (
          <div className="flex items-end gap-2 py-3">
            <Field
              className="flex-1"
              label={t(me.host === 'server' ? 'Folder on the server' : 'Folder')}
              hint={
                state?.folderError ? (
                  <span className="text-alert">{state.folderError}</span>
                ) : (
                  t('For example a folder inside your Obsidian vault. Empty saves nothing.')
                )
              }
              spellCheck={false}
              {...folder}
            />
            {pick && (
              <Button
                className="mb-[1.65rem]"
                onClick={async () => {
                  const chosen = await pick(t('Folder for Markdown files'))
                  if (chosen) await set({ markdown: { folder: chosen } })
                }}
              >
                <FolderOpen className="size-4" /> {t('Choose')}
              </Button>
            )}
          </div>
        )}
        {platform().kind !== 'desktop' && <BrowserFolder />}
        <Switch
          label={t('Save the whole article')}
          hint={t('Otherwise only its summary and your note')}
          checked={markdown.fullText}
          onChange={(fullText) => void set({ markdown: { fullText } })}
        />
        <Switch
          label={t('Save summaries too')}
          checked={markdown.summaries}
          onChange={(summaries) => void set({ markdown: { summaries } })}
        />
        <Words
          label={t('Tags')}
          placeholder={t('Add a tag')}
          value={markdown.tags}
          onChange={(tags) => void set({ markdown: { tags } })}
        />
      </Section>
      <Section title="Obsidian">
        <Field
          className="py-3"
          label={t('Name of your vault')}
          hint={t('Adds an "Open in Obsidian" button to every article and summary.')}
          {...vault}
        />
      </Section>
      <Section
        title={t('Other programs')}
        about={t(
          'Every saved item can also be sent to an address as JSON with its Markdown, for example to n8n or a script.',
        )}
      >
        <Field
          className="py-3"
          type="url"
          label={t('Webhook')}
          placeholder="https://"
          hint={state?.webhookError && <span className="text-alert">{state.webhookError}</span>}
          {...webhook}
        />
        {me.host === 'server' && (
          <p className="text-[0.9375rem] text-muted leading-relaxed">
            {t(
              'Scripts and MCP clients can use the same commands as this app. Create a key for them under Devices.',
            )}
          </p>
        )}
      </Section>
    </>
  )
}

/** Browsers with folder access can write into a vault on this computer although the server is elsewhere. */
function BrowserFolder() {
  const client = useClient()
  const { name, supported, choose, forget } = useBrowserFolder()
  if (!supported) return null
  return (
    <div className="setting">
      <div className="min-w-0">
        <div className="font-semibold text-[0.9375rem]">{t('Folder on this computer')}</div>
        <div className="hint">
          {name
            ? t('{name}. New files are written while Flugpost is open here.', { name })
            : t('This browser can write the files into a folder you choose.')}
        </div>
      </div>
      <span className="flex gap-2">
        {name && (
          <Button small onClick={() => void forget()}>
            {t('Stop')}
          </Button>
        )}
        <Button
          small
          onClick={async () => {
            if (await choose()) {
              const count = await saveToBrowserFolder(client)
              toast(t('{n} files saved', { n: count }))
            }
          }}
        >
          {t(name ? 'Choose another' : 'Choose')}
        </Button>
      </span>
    </div>
  )
}

const placeNames = {
  server: 'Flugpost server',
  folder: 'Folder',
  webdav: 'WebDAV',
  drive: 'Google Drive',
}

export function SyncSettings() {
  const { data: me } = useData('accounts.me')
  if (!me) return <Loading />
  return me.host === 'server' ? <Devices /> : <SyncPlace />
}

function SyncPlace() {
  const run = useRun()
  const { data: state } = useData('sync.state')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<'server' | 'folder' | 'webdav' | 'drive'>()
  if (!state) return <Loading />
  return (
    <Section
      title={t('Sync')}
      about={t(
        'Feeds, folders, rules, settings, bookmarks, notes and what you have read stay the same on all your devices. AI keys never leave this one.',
      )}
    >
      {state.kind ? (
        <div className="grid gap-4 py-3">
          <div>
            <div className="font-semibold">
              {t(placeNames[state.kind])}
              {state.name && state.name !== placeNames[state.kind] && `: ${state.name}`}
            </div>
            {state.error ? (
              <p className="text-alert">{state.error}</p>
            ) : (
              <p className="text-muted">
                {state.at
                  ? t('Last synced {time}', { time: longTime(state.at) })
                  : t('Not synced yet')}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <Button
              busy={busy}
              onClick={async () => {
                setBusy(true)
                await run('sync.now', {})
                setBusy(false)
              }}
            >
              <RefreshCw className="size-4" /> {t('Sync now')}
            </Button>
            <Button onClick={() => void run('sync.disconnect', {})}>{t('Stop syncing')}</Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-2.5 py-3 sm:grid-cols-2">
          {(
            [
              [
                'folder',
                'A folder that another program syncs, such as Dropbox, Syncthing or iCloud',
                state.can.folder,
              ],
              [
                'drive',
                'A hidden app folder in your Google Drive. Flugpost sees nothing else there.',
                state.can.drive,
              ],
              ['webdav', 'Nextcloud, ownCloud and many hard drives in home networks', true],
              ['server', 'Your own server, also used in the browser', true],
            ] as const
          )
            .filter(([, , possible]) => possible)
            .map(([kind, about]) => (
              <button key={kind} type="button" className="provider" onClick={() => setOpen(kind)}>
                <span className="font-semibold">{t(placeNames[kind])}</span>
                <span className="text-muted text-sm leading-snug">{t(about)}</span>
              </button>
            ))}
        </div>
      )}
      {open === 'drive' ? (
        <ConnectDrive onClose={() => setOpen(undefined)} />
      ) : (
        open && <ConnectPlace kind={open} onClose={() => setOpen(undefined)} />
      )}
    </Section>
  )
}

function ConnectPlace({
  kind,
  onClose,
}: {
  kind: 'server' | 'folder' | 'webdav'
  onClose: () => void
}) {
  const run = useRun()
  const [fields, setFields] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const field = (name: string) => ({
    value: fields[name] ?? '',
    required: true,
    onChange: (event: { target: { value: string } }) =>
      setFields((all) => ({ ...all, [name]: event.target.value })),
  })
  const get = (name: string) => fields[name] ?? ''
  const pick = platform().pickFolder
  return (
    <Dialog title={t(placeNames[kind])} open onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault()
          setBusy(true)
          const result = await run(
            'sync.connect',
            kind === 'folder'
              ? { kind, folder: get('folder') }
              : kind === 'server'
                ? { kind, url: get('url'), token: get('token') }
                : { kind, url: get('url'), user: get('user'), password: get('password') },
          )
          setBusy(false)
          if (result) onClose()
        }}
      >
        {kind === 'folder' ? (
          <div className="flex items-end gap-2">
            <Field className="flex-1" label={t('Folder')} spellCheck={false} {...field('folder')} />
            {pick && (
              <Button
                onClick={async () => {
                  const folder = await pick(t('Folder for syncing'))
                  if (folder) setFields((all) => ({ ...all, folder }))
                }}
              >
                {t('Choose')}
              </Button>
            )}
          </div>
        ) : (
          <Field label={t('Address')} type="url" placeholder="https://" {...field('url')} />
        )}
        {kind === 'server' && (
          <Field
            label={t('Device key')}
            type="password"
            autoComplete="off"
            hint={t('Create one in the browser on your server, under Settings, Devices.')}
            {...field('token')}
          />
        )}
        {kind === 'webdav' && (
          <>
            <Field label={t('User name')} autoComplete="off" {...field('user')} />
            <Field
              label={t('App password')}
              type="password"
              autoComplete="off"
              hint={t('Nextcloud creates one under Settings, Security.')}
              {...field('password')}
            />
          </>
        )}
        <Button look="solid" type="submit" busy={busy} className="justify-self-end">
          {t(busy ? 'Syncing for the first time' : 'Connect')}
        </Button>
      </form>
    </Dialog>
  )
}

function ConnectDrive({ onClose }: { onClose: () => void }) {
  const run = useRun()
  const client = useClient()
  const [start, setStart] = useState<Output<'sync.startDrive'>>()
  // biome-ignore lint/correctness/useExhaustiveDependencies: asks for one code when the dialog opens
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    void run('sync.startDrive', {}).then((code) => {
      if (stopped) return
      if (!code) return onClose()
      setStart(code)
      const ask = async () => {
        const result = await client
          .call('sync.finishDrive', { deviceCode: code.deviceCode })
          .catch(() => undefined)
        if (stopped) return
        if (!result || result.done) return onClose()
        timer = setTimeout(ask, code.interval * 1000)
      }
      timer = setTimeout(ask, code.interval * 1000)
    })
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])
  return (
    <Dialog title="Google Drive" open onClose={onClose}>
      {start ? (
        <div className="grid justify-items-start gap-4">
          <p>{t('Open this Google page and enter the code:')}</p>
          <a className="link" href={start.url} target="_blank" rel="noopener noreferrer">
            {start.url}
          </a>
          <p className="head select-all text-4xl tracking-widest">{start.code}</p>
          <p className="text-muted">{t('This window closes when Google has answered.')}</p>
        </div>
      ) : (
        <Loading />
      )}
    </Dialog>
  )
}

function Devices() {
  const run = useRun()
  const { data: me } = useData('accounts.me')
  const { data: devices, refetch } = useData('accounts.devices')
  const [name, setName] = useState('')
  const [key, setKey] = useState<string>()
  const [dialog, confirm] = useConfirm()
  const address = new URL('./', location.href).href.replace(/#.*$/, '')
  return (
    <>
      <Section
        title={t('Apps, scripts and MCP')}
        about={t(
          'Each app gets its own key, so you can sign out one without the others. The key can do everything you can.',
        )}
      >
        <form
          className="flex items-end gap-2 py-3"
          onSubmit={async (event) => {
            event.preventDefault()
            const result = await run('accounts.addDevice', { name })
            if (!result) return
            setKey(result.key)
            setName('')
            void refetch()
          }}
        >
          <Field
            className="flex-1"
            label={t('Name')}
            placeholder={t('For example Phone')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" disabled={!name.trim()}>
            <Plus className="size-4" /> {t('Create a key')}
          </Button>
        </form>
        <p className="text-[0.9375rem] text-muted leading-relaxed">
          {t('Address for apps: {address}', { address })}
          <br />
          {t('Address for MCP: {address}', { address: `${address}mcp` })}
        </p>
      </Section>
      <Section title={t('Signed in')}>
        {devices?.map((device) => (
          <div key={device.id} className="feed-row">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{device.name}</div>
              <div className="text-muted text-sm">
                {t('Last used {time}', { time: shortTime(device.usedAt) })}
              </div>
            </div>
            <Button
              small
              onClick={async () => {
                const yes = await confirm({
                  title: t('Sign out {name}?', { name: device.name }),
                  action: t('Sign out'),
                })
                if (!yes) return
                await run('accounts.removeDevice', { id: device.id })
                void refetch()
              }}
            >
              {t('Sign out')}
            </Button>
          </div>
        ))}
      </Section>
      {me?.name && <Password name={me.name} />}
      <Dialog title={t('Your new key')} open={Boolean(key)} onClose={() => setKey(undefined)}>
        <p className="text-muted">{t('Copy it now. It is not shown again.')}</p>
        <code className="select-all break-all rounded-ui bg-raised p-3">{key}</code>
        <Button
          look="solid"
          className="justify-self-end"
          onClick={async () => {
            await navigator.clipboard.writeText(key ?? '')
            toast(t('Key copied'))
          }}
        >
          <Copy className="size-4" /> {t('Copy the key')}
        </Button>
      </Dialog>
      {dialog}
    </>
  )
}

function Password({ name }: { name: string }) {
  const run = useRun()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  return (
    <Section title={t('Account')} about={t('Signed in as {name}', { name })}>
      <form
        className="grid max-w-md gap-3 py-3"
        onSubmit={async (event) => {
          event.preventDefault()
          if ((await run('accounts.changePassword', { current, next })) === false) return
          setCurrent('')
          setNext('')
          toast(t('Password changed'))
        }}
      >
        <Field
          label={t('Current password')}
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
        />
        <Field
          label={t('New password')}
          type="password"
          autoComplete="new-password"
          hint={t('At least 10 characters')}
          value={next}
          onChange={(event) => setNext(event.target.value)}
        />
        <div className="flex gap-2">
          <Button type="submit" disabled={!current || next.length < 10}>
            {t('Change the password')}
          </Button>
          {platform().signOut && (
            <Button onClick={() => void platform().signOut?.()}>{t('Sign out')}</Button>
          )}
        </div>
      </form>
    </Section>
  )
}

export function Plugins() {
  const run = useRun()
  const client = useClient()
  const { data: plugins } = useData('plugins.list')
  const [url, setUrl] = useState('')
  const [preview, setPreview] = useState<{
    origin: { url?: string; source?: string }
    plugin: Omit<Manifest, 'code' | 'main'> & { can: string[]; size: number }
  }>()
  const [busy, setBusy] = useState(false)
  const [dialog, confirm] = useConfirm()

  const look = async (origin: { url?: string; source?: string }) => {
    setBusy(true)
    const plugin = await run('plugins.preview', origin)
    setBusy(false)
    if (plugin) setPreview({ origin, plugin })
  }

  return (
    <Section
      title={t('Plugins')}
      about={t(
        'Plugins add themes, article actions and pages. They run in a closed frame and can only use what you agree to.',
      )}
    >
      {plugins?.map((plugin) => (
        <div key={plugin.id} className="feed-row">
          <div className="min-w-0 flex-1">
            <div className="font-semibold">
              {plugin.name} <span className="font-normal text-muted text-sm">{plugin.version}</span>
            </div>
            <div className="text-muted text-sm">{plugin.description}</div>
          </div>
          <input
            type="checkbox"
            role="switch"
            className="switch"
            aria-label={plugin.name}
            checked={plugin.enabled}
            onChange={(event) =>
              void run('plugins.enable', { id: plugin.id, enabled: event.target.checked })
            }
          />
          <IconButton
            label={t('Remove {name}', { name: plugin.name })}
            onClick={async () => {
              if (
                await confirm({
                  title: t('Remove {name}?', { name: plugin.name }),
                  action: t('Remove'),
                })
              )
                await run('plugins.remove', { id: plugin.id })
            }}
          >
            <Trash2 className="size-[1.1rem]" />
          </IconButton>
        </div>
      ))}
      <form
        className="flex flex-wrap items-end gap-2 py-3"
        onSubmit={(event) => {
          event.preventDefault()
          void look({ url })
        }}
      >
        <Field
          className="min-w-56 flex-1"
          label={t('Address of a plugin')}
          placeholder="https://example.com/plugin.json"
          spellCheck={false}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <Button type="submit" busy={busy} disabled={!url.trim()}>
          {t('Look at it')}
        </Button>
        <Button
          onClick={async () => {
            const source = await pickFile('.json,application/json')
            if (source) await look({ source })
          }}
        >
          {t('From a file')}
        </Button>
      </form>
      <Dialog
        title={preview?.plugin.name ?? ''}
        open={Boolean(preview)}
        onClose={() => setPreview(undefined)}
      >
        {preview && (
          <>
            <p className="text-muted">
              {preview.plugin.description}{' '}
              {preview.plugin.author && t('By {name}.', { name: preview.plugin.author })}{' '}
              {preview.plugin.version}
            </p>
            {preview.plugin.can.length > 0 ? (
              <div>
                <p className="font-semibold">{t('This plugin can:')}</p>
                <ul className="mt-1.5 list-disc ps-5 leading-relaxed">
                  {preview.plugin.can.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p>{t('It cannot read or change anything.')}</p>
            )}
            {preview.plugin.hosts.length > 0 && (
              <p className="rounded-ui bg-alert-fill p-3 text-on-alert-fill">
                {t('It can send data to: {hosts}', { hosts: preview.plugin.hosts.join(', ') })}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button onClick={() => setPreview(undefined)}>{t('Cancel')}</Button>
              <Button
                look="solid"
                onClick={async () => {
                  if (await run('plugins.install', preview.origin)) {
                    toast(t('{name} is installed', { name: preview.plugin.name }))
                    if (preview.plugin.theme)
                      await client.call('settings.update', { theme: preview.plugin.id })
                    setPreview(undefined)
                    setUrl('')
                  }
                }}
              >
                {t('Install')}
              </Button>
            </div>
          </>
        )}
      </Dialog>
      {dialog}
    </Section>
  )
}

export function Data() {
  const run = useRun()
  const opml = useOpml()
  const [dialog, confirm] = useConfirm()
  return (
    <>
      <Section
        title={t('Feeds')}
        about={t('OPML is the format that every feed reader understands.')}
      >
        <div className="flex flex-wrap gap-2 py-3">
          <Button onClick={() => void opml.load()}>{t('Import feeds')}</Button>
          <Button onClick={() => void opml.save()}>{t('Export feeds')}</Button>
        </div>
      </Section>
      <Section
        title={t('Everything')}
        about={t(
          'Feeds, folders, rules, settings, bookmarks, notes and what you have read, in one file. AI keys are left out.',
        )}
      >
        <div className="flex flex-wrap gap-2 py-3">
          <Button
            onClick={async () => {
              const data = await run('data.export', {})
              if (data)
                saveFile(
                  `flugpost-${new Date().toISOString().slice(0, 10)}.json`,
                  JSON.stringify(data),
                  'application/json',
                )
            }}
          >
            {t('Export everything')}
          </Button>
          <Button
            onClick={async () => {
              const text = await pickFile('.json,application/json')
              if (!text) return
              const yes = await confirm({
                title: t('Import this file?'),
                text: t(
                  'It is added to what is here. Where both know the same thing, the newer one wins.',
                ),
                action: t('Import'),
              })
              if (!yes) return
              let data: unknown
              try {
                data = JSON.parse(text)
              } catch {}
              const result = await run('data.import', { data })
              if (result) toast(t('{feeds} feeds and {bookmarks} bookmarks imported', result))
            }}
          >
            {t('Import')}
          </Button>
        </div>
      </Section>
      {dialog}
    </>
  )
}

export const shortcuts: [string[], string][] = [
  [['j', 'k'], 'Next and previous article'],
  [['Enter'], 'Open'],
  [['Esc'], 'Back to the list'],
  [['Space'], 'Scroll, then the next article'],
  [['m'], 'Read or unread'],
  [['s'], 'Bookmark'],
  [['n'], 'Write a note'],
  [['v'], 'Open the website'],
  [['a'], 'Ask the assistant'],
  [['/'], 'Search'],
  [['r'], 'Check for new articles'],
  [['Shift', 'A'], 'Mark all as read'],
  [['g', 'h'], 'Go to Home'],
  [['g', 'u'], 'Go to Unread'],
  [['g', 'b'], 'Go to Bookmarks'],
  [['g', 's'], 'Go to Summaries'],
  [['g', 'f'], 'Go to Feeds'],
  [['?'], 'This list'],
]

export const Shortcuts = () => (
  <dl className="grid gap-x-10 gap-y-2.5 sm:grid-cols-2">
    {shortcuts.map(([keys, text]) => (
      <div key={text} className="flex items-center justify-between gap-4">
        <dt>{t(text)}</dt>
        <dd className="flex gap-1">
          {keys.map((key) => (
            <kbd key={key} className="kbd">
              {key}
            </kbd>
          ))}
        </dd>
      </div>
    ))}
  </dl>
)

const photos: [string, string, string, string][] = [
  ['Altitude, day', 'Kaushik Panchal', 'CC0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  [
    'Altitude, night',
    'Tomas Sobek, "Milky Way before the dawn"',
    'CC BY-SA 2.0',
    'https://creativecommons.org/licenses/by-sa/2.0/',
  ],
  ['Night market', 'Brain Fox', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
]

export function About() {
  return (
    <>
      <Section
        title="Flugpost 0.1.0"
        about={t(
          'Your news by airmail. An open-source reader for feeds, with AI only where you want it.',
        )}
      >
        <p className="py-3">
          <a
            className="link"
            href="https://github.com/Pyrax/flugpost"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('Source code and help')}
          </a>
        </p>
      </Section>
      <Section title={t('Keyboard')}>
        <div className="py-3">
          <Shortcuts />
        </div>
      </Section>
      <Section title={t('Photos')}>
        <ul className="grid gap-1.5 py-3 text-[0.9375rem]">
          {photos.map(([where, who, license, link]) => (
            <li key={where}>
              {where}: {who},{' '}
              <a className="link" href={link} target="_blank" rel="noopener noreferrer">
                {license}
              </a>
            </li>
          ))}
        </ul>
      </Section>
    </>
  )
}
