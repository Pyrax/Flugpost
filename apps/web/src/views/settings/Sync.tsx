import { useClient, useData, useRun } from '@flugpost/app/data'
import { useAttempt, useKept } from '@flugpost/app/drafts'
import { longTime, t } from '@flugpost/app/language'
import { useVisit } from '@flugpost/app/lists'
import {
  aboutMissing,
  aboutSync,
  isCloud,
  missingClouds,
  type PlaceKind,
  placeNames,
  placeTitle,
  serverIn,
  storageAddress,
  storageCalled,
  storageOf,
  storages,
  syncPlaces,
  useCloud,
} from '@flugpost/app/sync'
import type { CloudKind, Output } from '@flugpost/core'
import { RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { serverOffer } from '../../app/arrivals.ts'
import { platform } from '../../app/platform.ts'
import { Button, Dialog, Field, Loading, Select, Spinner, WebLink } from '../../ui/index.tsx'
import { Waiting } from '../../ui/Waiting.tsx'
import { Mistake, Section } from './parts.tsx'

/** Where a device or a server syncs, and the ways to choose such a place. */
export function SyncPlace() {
  const run = useRun()
  const { data: state } = useData('sync.state')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<PlaceKind | CloudKind>()
  const [isStopped, setStopped] = useState(false)
  const offer = serverOffer.use()
  useEffect(() => {
    if (offer) setOpen('server')
  }, [offer])
  if (!state) return <Waiting for={['sync.state']} />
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
            <div className="font-semibold">{placeTitle(state)}</div>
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
              {missing} <WebLink href={aboutMissing}>{t('Why?')}</WebLink>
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

const StorageField = ({ value, onChange }: { value: string; onChange: (id: string) => void }) => (
  <div className="field">
    <label htmlFor="storage">{t('Storage')}</label>
    <Select id="storage" value={value} onChange={(event) => onChange(event.target.value)}>
      {storages.map(({ id, name }) => (
        <option key={id} value={id}>
          {t(name)}
        </option>
      ))}
    </Select>
  </div>
)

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
  const client = useClient()
  const visit = useVisit()
  // Someone who has to sign in again only types the new password.
  const { url = '', user = '' } = state.kind === kind ? state : {}
  const isAgain = url ? true : undefined
  const [offer] = useState(kind === 'server' ? serverOffer.get() : undefined)
  const isAnew = !url && !offer
  const {
    value: fields,
    change,
    forget,
  } = useKept(isAnew ? `sync ${kind}` : undefined, () => ({
    storage: url ? storageOf(url).id : 'nextcloud',
    folder: '',
    url,
    user,
    password: '',
    token: '',
    ...offer,
  }))
  const storage = storageCalled(fields.storage)
  const { busy, problem, attempt } = useAttempt()
  // The app only writes into folders that were chosen in its dialog, so nothing can be typed there.
  const choose = async () => {
    const folder = await platform().pickFolder?.(t('Folder for syncing'))
    if (folder) change({ folder })
  }
  const field = (name: keyof typeof fields) => ({
    value: fields[name],
    required: true,
    onChange: (event: { target: { value: string } }) => change({ [name]: event.target.value }),
  })
  const server = kind === 'server' ? serverIn(fields.url) : undefined
  const connect = () => {
    const { folder, url, user, password, token } = fields
    if (kind === 'folder') return client.call('sync.connect', { kind, folder })
    if (kind === 'server') return client.call('sync.connect', { kind, url, token, ...server })
    const address = storageAddress(storage, url, user)
    return client.call('sync.connect', { kind, url: address, user, password })
  }
  return (
    <Dialog title={t(placeNames[kind])} open onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault()
          const isConnected = await attempt(async () => {
            await connect()
            forget()
          })
          if (!isConnected) return
          // The feeds are here now, but not yet their articles.
          void visit()
          onClose()
        }}
      >
        {kind === 'webdav' && (
          <StorageField value={storage.id} onChange={(storage) => change({ storage })} />
        )}
        {kind === 'folder' ? (
          <div className="flex items-end gap-2">
            <Field
              className="flex-1"
              label={t('Folder')}
              readOnly
              value={fields.folder}
              onClick={choose}
            />
            <Button onClick={choose}>{t('Choose')}</Button>
          </div>
        ) : (
          (kind === 'server' || !storage.address) && (
            <Field
              label={t('Address')}
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="https://"
              hint={
                kind === 'webdav'
                  ? t(storage.addressHint ?? '')
                  : !offer &&
                    t(
                      'Open your server in a browser and go to Settings, Devices and account, Connect a phone. Copy the address there. It is all you need.',
                    )
              }
              {...field('url')}
            />
          )
        )}
        {kind === 'server' && !server && (
          <Field
            label={t(offer ? 'Code' : 'Device key')}
            type="password"
            autoComplete="off"
            hint={t(
              offer
                ? 'Is this your server? Your feeds, bookmarks and notes go there.'
                : 'Only if you type the address yourself. You can create one on the same page.',
            )}
            data-first={isAgain}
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
              hint={storage.hint && t(storage.hint)}
              data-first={isAgain}
              {...field('password')}
            />
          </>
        )}
        {problem && <Mistake>{problem}</Mistake>}
        <Button
          look="solid"
          type="submit"
          busy={busy}
          disabled={kind === 'folder' && !fields.folder}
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
