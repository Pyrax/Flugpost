import { useData, useRun } from '@flugpost/app/data'
import { longTime, t } from '@flugpost/app/language'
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
import { ExternalLink, RefreshCw } from 'lucide'
import { useEffect, useState } from 'react'
import { pickFolder } from '../../files.ts'
import { serverOffer } from '../../offer.ts'
import { copy, openLink } from '../../reading/actions.ts'
import { goBack, navigate, readRoute } from '../../router.ts'
import { Choice, Page } from '../../ui/form.tsx'
import { Button, Field, Group, Loading, Spinner, Tap } from '../../ui/index.tsx'

export function SyncSettings() {
  const { data: state } = useData('sync.state')
  const run = useRun()
  const [busy, setBusy] = useState(false)
  if (!state) return <Loading />
  const work = async (job: () => Promise<unknown>) => {
    setBusy(true)
    await job()
    setBusy(false)
  }
  const open = async (kind: PlaceKind | CloudKind) => {
    if (kind !== 'folder') return navigate({ view: 'settings', id: `sync ${kind}` })
    const folder = await pickFolder()
    if (folder) await work(() => run('sync.connect', { kind, folder }))
  }
  const missing = missingClouds(state)
  return (
    <Group about={aboutSync(state)}>
      {state.kind ? (
        <view className="flex flex-col gap-4 pt-3">
          <view className="flex flex-col gap-1">
            <text className="font-strong text-base text-ink leading-snug">{placeTitle(state)}</text>
            <text className={state.error ? 'text-alert text-sm' : 'text-muted text-sm'}>
              {state.error ??
                (state.at
                  ? t('Last synced {time}', { time: longTime(state.at) })
                  : t('Not synced yet'))}
            </text>
          </view>
          {state.signedOut ? (
            <Button look="solid" onTap={() => state.kind && void open(state.kind)}>
              {t('Sign in again')}
            </Button>
          ) : (
            <Button icon={RefreshCw} busy={busy} onTap={() => void work(() => run('sync.now', {}))}>
              {t('Sync now')}
            </Button>
          )}
          <Button onTap={() => void run('sync.disconnect', {})}>{t('Stop syncing')}</Button>
        </view>
      ) : (
        <view className="flex flex-col gap-3 pt-3">
          {syncPlaces(state).map(({ kind, name, about }) => (
            <Tap
              key={kind}
              onTap={() => void open(kind)}
              className="flex flex-col gap-1 rounded-ui border border-edge px-4 py-3.5"
            >
              <text className="font-strong text-base text-ink">{t(name)}</text>
              {about ? <text className="text-muted text-sm leading-snug">{t(about)}</text> : null}
            </Tap>
          ))}
          {missing ? (
            <Tap onTap={() => openLink(aboutMissing)} className="py-1">
              <text className="text-muted text-sm leading-snug">{`${missing} ${t('Why?')}`}</text>
            </Tap>
          ) : null}
        </view>
      )}
    </Group>
  )
}

export function ConnectSync({ kind }: { kind: 'server' | 'webdav' | CloudKind }) {
  const { data: state } = useData('sync.state')
  // The first round may end when the person is on another screen already.
  const close = () => {
    const { view, id } = readRoute()
    if (view === 'settings' && id === `sync ${kind}`) goBack()
  }
  return (
    <Page title={t(placeNames[kind])}>
      {!state ? (
        <Loading />
      ) : isCloud(kind) ? (
        <Cloud kind={kind} onDone={close} />
      ) : (
        <Place kind={kind} known={state.kind === kind ? state : {}} onDone={close} />
      )}
    </Page>
  )
}

function Place({
  kind,
  known,
  onDone,
}: {
  kind: 'server' | 'webdav'
  /** Someone who has to sign in again only types the new password. */
  known: { url?: string; user?: string }
  onDone: () => void
}) {
  const run = useRun()
  const offer = serverOffer.use()
  const [{ url, token, user, password }, setForm] = useState({
    url: known.url ?? '',
    token: '',
    user: known.user ?? '',
    password: '',
  })
  const [isOffered, setOffered] = useState(false)
  useEffect(() => {
    if (kind !== 'server' || !offer) return
    setOffered(true)
    setForm((form) => ({ ...form, ...offer }))
    serverOffer.set(undefined)
  }, [kind, offer])
  const [busy, setBusy] = useState(false)
  const field = (name: 'url' | 'token' | 'user' | 'password', value: string) => ({
    value,
    onChange: (next: string) => setForm((form) => ({ ...form, [name]: next })),
  })
  const [storage, setStorage] = useState(
    known.url ? storageOf(known.url) : (storages[0] as Storage),
  )
  const asksAddress = kind === 'server' || !storage.address
  const isFull = Boolean((url || !asksAddress) && (kind === 'server' ? token : user && password))
  return (
    <view className="flex flex-col gap-5 px-5 pt-6">
      {kind === 'webdav' ? (
        <Choice
          title={t('Storage')}
          value={storage.id}
          options={storages.map(({ id, name }) => [id, t(name)])}
          onChange={(id) => setStorage(storages.find((entry) => entry.id === id) ?? storage)}
        />
      ) : null}
      {asksAddress ? (
        <Field label={t('Address')} placeholder="https://" {...field('url', url)} />
      ) : null}
      {kind === 'server' ? (
        <Field
          label={t(isOffered ? 'Code' : 'Device key')}
          type="password"
          hint={t(
            isOffered
              ? 'Is this your server? Your feeds, bookmarks and notes go there.'
              : 'Easier: open Flugpost in the browser of a computer, then Settings, Devices and account, Connect a phone.',
          )}
          {...field('token', token)}
        />
      ) : (
        <>
          <Field label={t('User name')} {...field('user', user)} />
          <Field
            label={t('Password')}
            type="password"
            hint={t(storage.hint)}
            {...field('password', password)}
          />
        </>
      )}
      <Button
        look="solid"
        busy={busy}
        disabled={!isFull}
        onTap={async () => {
          setBusy(true)
          const result = await run(
            'sync.connect',
            kind === 'server'
              ? { kind, url, token }
              : { kind, url: storageAddress(storage, url, user), user, password },
          )
          setBusy(false)
          if (result) onDone()
        }}
      >
        {busy ? t('Syncing for the first time') : t('Connect')}
      </Button>
    </view>
  )
}

function Cloud({ kind, onDone }: { kind: CloudKind; onDone: () => void }) {
  const { invitation, busy, finish } = useCloud(kind, onDone)
  const [code, setCode] = useState('')
  const name = placeNames[kind]
  if (!invitation) return <Loading />
  const { url, code: shown } = invitation
  if (shown && busy)
    return (
      <view className="flex flex-row items-center gap-3 px-5 pt-6">
        <Spinner />
        <text className="min-w-0 flex-1 text-base text-ink">
          {t('Signed in. Syncing for the first time')}
        </text>
      </view>
    )
  if (shown)
    return (
      <view className="flex flex-col gap-5 px-5 pt-6">
        <text className="text-base text-ink leading-normal">
          {t('Enter this code on the page of {name}:', { name })}
        </text>
        <Tap onTap={() => copy(shown, t('Code copied'))} className="py-2">
          <text className="font-head text-4xl text-ink">{shown}</text>
        </Tap>
        <Button
          look="solid"
          icon={ExternalLink}
          onTap={() => {
            copy(shown, t('Code copied'))
            openLink(url)
          }}
        >
          {t('Copy the code and open the page')}
        </Button>
        <text className="text-muted text-sm leading-snug">
          {t('This page closes when you are done there.')}
        </text>
      </view>
    )
  return (
    <view className="flex flex-col gap-5 px-5 pt-6">
      <text className="text-base text-ink leading-normal">
        {t('Allow Flugpost on the page of {name}. It then shows a code.', { name })}
      </text>
      <Button look={code ? 'line' : 'solid'} icon={ExternalLink} onTap={() => openLink(url)}>
        {t('Open the page')}
      </Button>
      <Field label={t('Code from the page')} value={code} onChange={setCode} />
      <Button
        look={code ? 'solid' : 'line'}
        busy={busy}
        disabled={!code.trim()}
        onTap={() => void finish(code)}
      >
        {busy ? t('Syncing for the first time') : t('Connect')}
      </Button>
    </view>
  )
}
