import { useData, useRun } from '@flugpost/app/data'
import { longTime, t } from '@flugpost/app/language'
import { placeNames, syncPlaces, useDriveCode } from '@flugpost/app/sync'
import { RefreshCw } from 'lucide'
import { useEffect, useState } from 'react'
import { folderName, pickFolder } from '../../files.ts'
import { serverOffer } from '../../offer.ts'
import { copy, openLink } from '../../reading/actions.ts'
import { goBack, navigate } from '../../router.ts'
import { Page } from '../../ui/form.tsx'
import { Button, Field, Group, Loading, Tap } from '../../ui/index.tsx'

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
  const open = async (kind: 'server' | 'folder' | 'webdav' | 'drive') => {
    if (kind !== 'folder') return navigate({ view: 'settings', id: `sync ${kind}` })
    const folder = await pickFolder()
    if (folder) await work(() => run('sync.connect', { kind, folder }))
  }
  const name = state.kind === 'folder' ? folderName(state.name ?? '') : state.name
  return (
    <Group
      title={t('The same on all your devices')}
      about={t(
        'Feeds, folders, rules, settings, bookmarks, notes and what you have read stay the same on all your devices. AI keys never leave this one.',
      )}
    >
      {state.kind ? (
        <view className="flex flex-col gap-4 pt-3">
          <view className="flex flex-col gap-1">
            <text className="font-strong text-base text-ink leading-snug">
              {name && name !== placeNames[state.kind]
                ? `${t(placeNames[state.kind])}: ${name}`
                : t(placeNames[state.kind])}
            </text>
            <text className={state.error ? 'text-alert text-sm' : 'text-muted text-sm'}>
              {state.error ??
                (state.at
                  ? t('Last synced {time}', { time: longTime(state.at) })
                  : t('Not synced yet'))}
            </text>
          </view>
          <Button icon={RefreshCw} busy={busy} onTap={() => void work(() => run('sync.now', {}))}>
            {t('Sync now')}
          </Button>
          <Button onTap={() => void run('sync.disconnect', {})}>{t('Stop syncing')}</Button>
        </view>
      ) : (
        <view className="flex flex-col gap-3 pt-3">
          {syncPlaces(state).map(({ kind, about }) => (
            <Tap
              key={kind}
              disabled={busy}
              onTap={() => void open(kind)}
              className="flex flex-col gap-1 rounded-ui border border-edge px-4 py-3.5"
            >
              <text className="font-strong text-base text-ink">{t(placeNames[kind])}</text>
              <text className="text-muted text-sm leading-snug">{t(about)}</text>
            </Tap>
          ))}
        </view>
      )}
    </Group>
  )
}

export function ConnectSync({ kind }: { kind: 'server' | 'webdav' | 'drive' }) {
  return (
    <Page title={t(placeNames[kind])}>{kind === 'drive' ? <Drive /> : <Place kind={kind} />}</Page>
  )
}

function Place({ kind }: { kind: 'server' | 'webdav' }) {
  const run = useRun()
  const offer = serverOffer.use()
  const [{ url, token, user, password }, setForm] = useState({
    url: '',
    token: '',
    user: '',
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
  const isFull = Boolean(url && (kind === 'server' ? token : user && password))
  return (
    <view className="flex flex-col gap-5 px-5 pt-6">
      <Field label={t('Address')} placeholder="https://" {...field('url', url)} />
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
            label={t('App password')}
            type="password"
            hint={t('Nextcloud creates one under Settings, Security.')}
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
            kind === 'server' ? { kind, url, token } : { kind, url, user, password },
          )
          setBusy(false)
          if (result) goBack()
        }}
      >
        {busy ? t('Syncing for the first time') : t('Connect')}
      </Button>
    </view>
  )
}

function Drive() {
  const code = useDriveCode(goBack)
  if (!code) return <Loading />
  return (
    <view className="flex flex-col gap-5 px-5 pt-6">
      <text className="text-base text-ink leading-normal">
        {t('Copy this code, open the page of Google and enter it there.')}
      </text>
      <Tap onTap={() => copy(code.code, t('Code copied'))} className="py-2">
        <text className="font-head text-4xl text-ink">{code.code}</text>
      </Tap>
      <Button
        look="solid"
        onTap={() => {
          copy(code.code, t('Code copied'))
          openLink(code.url)
        }}
      >
        {t('Copy it and open Google')}
      </Button>
      <text className="text-muted text-sm leading-snug">
        {t('This page closes when Google has answered.')}
      </text>
    </view>
  )
}
