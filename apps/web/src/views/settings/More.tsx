import { queries, useClient, useData, useRun } from '@flugpost/app/data'
import { imported, readExport } from '@flugpost/app/feeds'
import { longTime, shortTime, t } from '@flugpost/app/language'
import { about } from '@flugpost/app/settings'
import {
  aboutMissing,
  aboutSync,
  type CloudKind,
  isCloud,
  missingClouds,
  type PlaceKind,
  placeNames,
  placeTitle,
  type Storage,
  storageAddress,
  storageOf,
  storages,
  syncPlaces,
  useCloud,
} from '@flugpost/app/sync'
import { during, toast } from '@flugpost/app/toast'
import type { Output } from '@flugpost/core'
import { Copy, FolderOpen, Plus, RefreshCw, Smartphone, X } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { renderSVG } from 'uqr'
import { serverOffer } from '../../app/arrivals.ts'
import { saveToBrowserFolder, useBrowserFolder } from '../../app/folder.ts'
import { platform } from '../../app/platform.ts'
import {
  Button,
  Dialog,
  Field,
  Loading,
  pickFile,
  Select,
  Spinner,
  Switch,
  saveFile,
  toClipboard,
  useConfirm,
  useDraft,
} from '../../ui/index.tsx'
import { useOpmlFiles } from '../Feeds.tsx'
import { ChosenFolder, isLocal, Section, useSettings } from './parts.tsx'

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
  if (!settings || !me) return <Loading />
  const { markdown } = settings
  const { kind, nameFolder, pickFolder: pick } = platform()
  return (
    <>
      <Section
        title={t('Save as Markdown files')}
        about={t(
          'Bookmarks, notes and summaries become plain files with title, source, date and tags at the top. Obsidian and other programs read them directly.',
        )}
      >
        {me.can.folder && nameFolder && (
          <ChosenFolder
            folder={markdown.folder}
            title={t('Folder for Markdown files')}
            problem={state?.folderError}
            onChange={(chosen) => void set({ markdown: { folder: chosen } })}
          />
        )}
        {me.can.folder && !nameFolder && (
          <div className="flex items-end gap-2 py-3">
            <Field
              className="flex-1"
              label={t(me.host === 'server' ? 'Folder on the server' : 'Folder')}
              hint={
                state?.folderError ? (
                  <span className="text-alert">{state.folderError}</span>
                ) : (
                  t(
                    me.host === 'server'
                      ? 'A folder inside the one that your administrator has set, for example Obsidian/News. Empty saves nothing.'
                      : 'For example a folder inside your Obsidian vault. Empty saves nothing.',
                  )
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
        {kind !== 'desktop' && kind !== 'phone' && <BrowserFolder />}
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
              const count = await during(t('Saving the files'), saveToBrowserFolder(client))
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

export function SyncSettings() {
  const { data: me } = useData('accounts.me')
  if (!me) return <Loading />
  return me.host === 'server' ? <Devices /> : <SyncPlace />
}

function SyncPlace() {
  const run = useRun()
  const { data: state } = useData('sync.state')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<PlaceKind | CloudKind>()
  const [isStopped, setStopped] = useState(false)
  const offer = serverOffer.use()
  useEffect(() => {
    if (offer) setOpen('server')
  }, [offer])
  if (!state) return <Loading />
  const close = (kind: PlaceKind | CloudKind) => {
    if (kind === 'server') serverOffer.set(undefined)
    // The first round may end when another window is open already.
    setOpen((now) => (now === kind ? undefined : now))
  }
  const missing = missingClouds(state)
  return (
    <Section title={state.can.server ? undefined : t('Cloud storage')} about={aboutSync(state)}>
      {state.kind ? (
        <div className="grid gap-4 py-3">
          <div>
            <div className="font-semibold">{placeTitle(state, platform().nameFolder)}</div>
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
          <div className="flex flex-wrap gap-2">
            {state.signedOut ? (
              <Button look="solid" onClick={() => setOpen(state.kind)}>
                {t('Sign in again')}
              </Button>
            ) : (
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
            )}
            <Button
              onClick={async () => {
                await run('sync.disconnect', {})
                setStopped(true)
              }}
            >
              {t('Stop syncing')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 py-3">
          <div className="grid gap-2.5 sm:grid-cols-2">
            {syncPlaces(state).map(({ kind, name, about }, index) => (
              <button
                key={kind}
                ref={isStopped && index === 0 ? takeFocus : undefined}
                type="button"
                className="provider justify-center"
                onClick={() => setOpen(kind)}
              >
                <span className="font-semibold">{t(name)}</span>
                {about && <span className="text-muted text-sm leading-snug">{t(about)}</span>}
              </button>
            ))}
          </div>
          {missing && (
            <p className="text-muted text-sm">
              {missing}{' '}
              <a className="link" href={aboutMissing} target="_blank" rel="noopener noreferrer">
                {t('Why?')}
              </a>
            </p>
          )}
        </div>
      )}
      {open &&
        (isCloud(open) ? (
          <ConnectCloud kind={open} onClose={() => close(open)} />
        ) : (
          <ConnectPlace kind={open} state={state} onClose={() => close(open)} />
        ))}
    </Section>
  )
}

/** For a `ref`: brings the keyboard to what appeared in the place of something else. */
const takeFocus = (element: HTMLElement | null) => element?.focus()

function ConnectPlace({
  kind,
  state,
  onClose,
}: {
  kind: PlaceKind
  state: Output<'sync.state'>
  onClose: () => void
}) {
  const run = useRun()
  // Someone who has to sign in again only types the new password.
  const { url = '', user = '' } = state.kind === kind ? state : {}
  const [offer] = useState(kind === 'server' ? serverOffer.get() : undefined)
  const [fields, setFields] = useState<Record<string, string>>({ url, user, ...offer })
  const [busy, setBusy] = useState(false)
  const field = (name: string) => ({
    value: fields[name] ?? '',
    required: true,
    onChange: (event: { target: { value: string } }) =>
      setFields((all) => ({ ...all, [name]: event.target.value })),
  })
  const get = (name: string) => fields[name] ?? ''
  const { nameFolder, pickFolder: pick } = platform()
  const [storage, setStorage] = useState(url ? storageOf(url) : (storages[0] as Storage))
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
                : {
                    kind,
                    url: storageAddress(storage, get('url'), get('user')),
                    user: get('user'),
                    password: get('password'),
                  },
          )
          setBusy(false)
          if (result) onClose()
        }}
      >
        {kind === 'webdav' && (
          <div className="field">
            <label htmlFor="storage">{t('Storage')}</label>
            <Select
              id="storage"
              value={storage.id}
              onChange={(event) =>
                setStorage(storages.find(({ id }) => id === event.target.value) ?? storage)
              }
            >
              {storages.map(({ id, name }) => (
                <option key={id} value={id}>
                  {t(name)}
                </option>
              ))}
            </Select>
          </div>
        )}
        {kind === 'folder' && nameFolder ? (
          <ChosenFolder
            folder={get('folder')}
            title={t('Folder for syncing')}
            onChange={(folder) => setFields((all) => ({ ...all, folder }))}
          />
        ) : kind === 'folder' ? (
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
          (kind === 'server' || !storage.address) && (
            <Field
              label={t('Address')}
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="https://"
              {...field('url')}
            />
          )
        )}
        {kind === 'server' && (
          <Field
            label={t(offer ? 'Code' : 'Device key')}
            type="password"
            autoComplete="off"
            hint={t(
              offer
                ? 'Is this your server? Your feeds, bookmarks and notes go there.'
                : 'Create one in the browser on your server, under Settings, Devices and account.',
            )}
            {...field('token')}
          />
        )}
        {kind === 'webdav' && (
          <>
            <Field label={t('User name')} autoComplete="off" {...field('user')} />
            <Field
              label={t('Password')}
              type="password"
              autoComplete="off"
              hint={t(storage.hint)}
              {...field('password')}
            />
          </>
        )}
        <Button
          look="solid"
          type="submit"
          busy={busy}
          disabled={kind === 'folder' && !get('folder')}
          className="justify-self-end"
        >
          {t(busy ? 'Syncing for the first time' : 'Connect')}
        </Button>
      </form>
    </Dialog>
  )
}

function ConnectCloud({ kind, onClose }: { kind: CloudKind; onClose: () => void }) {
  const { invitation, busy, finish } = useCloud(kind, onClose)
  const [code, setCode] = useState('')
  const name = placeNames[kind]
  const page = (
    <a
      ref={takeFocus}
      className="button button-solid"
      href={invitation?.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-describedby="how"
    >
      {t('Open the page')}
    </a>
  )
  return (
    <Dialog title={name} open onClose={onClose}>
      {!invitation ? (
        <Loading />
      ) : !invitation.code ? (
        <form
          className="grid justify-items-start gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void finish(code)
          }}
        >
          <p id="how">
            {t('Allow Flugpost on the page of {name}. It then shows a code.', { name })}
          </p>
          {page}
          <Field
            className="w-full"
            label={t('Code from the page')}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button look="solid" type="submit" busy={busy} className="justify-self-end">
            {t(busy ? 'Syncing for the first time' : 'Connect')}
          </Button>
        </form>
      ) : busy ? (
        <p role="status" className="flex items-center gap-2">
          <Spinner /> {t('Signed in. Syncing for the first time')}
        </p>
      ) : (
        <div className="grid justify-items-start gap-4">
          <div id="how" className="grid gap-4">
            <p>{t('Enter this code on the page of {name}:', { name })}</p>
            <p className="head select-all text-4xl tracking-widest">{invitation.code}</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {page}
            <span className="select-all text-muted text-sm">{invitation.url}</span>
          </div>
          <p className="text-muted">{t('This window closes when you are done there.')}</p>
        </div>
      )}
    </Dialog>
  )
}

/** The page that `ForPhone` shows. What stands behind the # never reaches the server or its log. */
const connectAddress = (address: string, key: string) => `${address}#/connect/${key}`

/** A key for a phone, as a picture that its camera reads. */
function ConnectPhone({ address }: { address: string }) {
  const run = useRun()
  const [offer, setOffer] = useState<Output<'accounts.pairPhone'>>()
  const isOnlyHere = isLocal(address)
  const { data: devices } = useData('accounts.devices', {}, { every: offer ? 2000 : undefined })
  const isUsed = devices?.some(
    ({ kind, createdAt }) => kind === 'device' && offer && createdAt >= offer.createdAt,
  )
  useEffect(() => {
    if (!isUsed) return
    toast(t('Your phone is connected'))
    setOffer(undefined)
  }, [isUsed])
  return (
    <Section
      title={t('Phone')}
      about={t('Scan a code with the camera of your phone, and both show the same.')}
    >
      <div className="grid justify-items-start gap-3 py-3">
        {isOnlyHere && (
          <p className="text-muted leading-relaxed">
            {t(
              'You opened Flugpost as {host}, which only this computer knows. Open it by the address of the server first.',
              { host: new URL(address).host },
            )}
          </p>
        )}
        <Button
          disabled={isOnlyHere}
          look="solid"
          onClick={async () => setOffer((await run('accounts.pairPhone', {})) || undefined)}
        >
          <Smartphone className="size-4" /> {t('Connect a phone')}
        </Button>
      </div>
      <Dialog
        title={t('Connect a phone')}
        open={Boolean(offer)}
        onClose={() => {
          setOffer(undefined)
          if (offer) void run('accounts.removeDevice', { id: offer.id })
        }}
      >
        {offer && (
          <>
            <p className="text-muted leading-relaxed">
              {t(
                'Point the camera of your phone at this code. It works once and for 10 minutes, or until you close this window.',
              )}
            </p>
            <img
              className="mx-auto w-64 rounded-ui bg-white"
              alt={t('Code for the camera')}
              src={`data:image/svg+xml,${encodeURIComponent(renderSVG(connectAddress(address, offer.code), { border: 3 }))}`}
            />
            <details>
              <summary className="cursor-pointer text-muted">{t('Without a camera')}</summary>
              <p className="mt-2 leading-relaxed">
                {t('In the app, open Settings, Sync, Flugpost server and enter:')}
              </p>
              <p className="mt-2 break-all font-mono text-sm">
                {address}
                <br />
                {offer.code}
              </p>
            </details>
          </>
        )}
      </Dialog>
    </Section>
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
      <ConnectPhone address={address} />
      <Section
        title={t('Apps, scripts and MCP')}
        about={t(
          'Each app gets its own key, so you can sign out one without the others. The key can read and change your feeds, articles and settings and send articles to connected services. It never gets to accounts, passwords, keys or plugins.',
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
            placeholder={t('For example Backup script')}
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
      <SyncPlace />
      <Section title={t('Signed in')}>
        {devices?.map((device) => (
          <div key={device.id} className="feed-row">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{device.name}</div>
              <div className="text-muted text-sm">
                {device.isHere
                  ? t('This browser')
                  : device.usedAt === 0
                    ? t('Not used yet')
                    : t('Last used: {time}', { time: shortTime(device.usedAt) })}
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
            if (!(await toClipboard(key ?? ''))) return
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
  const [devices, setDevices] = useState(false)
  return (
    <Section title={t('Account')} about={t('Signed in as {name}', { name })}>
      <form
        className="grid max-w-md gap-3 py-3"
        onSubmit={async (event) => {
          event.preventDefault()
          if ((await run('accounts.changePassword', { current, next, devices })) === false) return
          setCurrent('')
          setNext('')
          // Other browsers were signed out by this.
          void queries.invalidateQueries({ queryKey: ['accounts.devices'] })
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
        <Switch
          label={t('Sign out apps and scripts too')}
          hint={t('Other browsers are signed out in any case.')}
          checked={devices}
          onChange={setDevices}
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

export function Data() {
  const run = useRun()
  const opml = useOpmlFiles()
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
          'Feeds, folders, rules, settings, bookmarks, notes and what you have read, in one file. Connections, plugins and all keys are left out.',
        )}
      >
        <div className="flex flex-wrap gap-2 py-3">
          <Button
            onClick={async () => {
              const data = await run('data.export', {}, t('Collecting everything'))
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
              const data = readExport(text)
              // Says what is wrong with the file.
              if (!data) return void run('data.import', { data })
              const yes = await confirm({
                title: t('Import this file?'),
                text: t(
                  'It is added to what is here, and what you removed since then comes back. Where both know the same thing, the newer one wins.',
                ),
                action: t('Import'),
              })
              if (!yes) return
              const result = await run('data.import', { data }, t('Importing the file'))
              if (result) toast(imported(result))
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
  [['o'], 'Send to'],
  [['v'], 'Open the website'],
  [['l'], 'Read aloud, pause'],
  [['a'], 'Ask the assistant'],
  [['/'], 'Search'],
  [['r'], 'Check for new articles'],
  [['Shift', 'A'], 'Mark all as read'],
  [['z'], 'Undo'],
  [['Shift J', 'Shift K'], 'Next and previous feed with something new'],
  [['g', 'h'], 'Go to Home'],
  [['g', 'u'], 'Go to Unread'],
  [['g', 'a'], 'Go to All articles'],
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

export function About() {
  return (
    <>
      <Section
        title={`Flugpost ${about.version}`}
        about={t(
          'Your news by airmail. An open-source reader for feeds, with AI only where you want it.',
        )}
      >
        <p className="py-3">
          <a className="link" href={about.source} target="_blank" rel="noopener noreferrer">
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
          {about.photos.map(({ where, who, license, link }) => (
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
