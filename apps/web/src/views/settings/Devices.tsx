import { queries, useData, useRun } from '@flugpost/app/data'
import { shortTime, t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Output } from '@flugpost/core'
import { Plus, Smartphone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { renderSVG } from 'uqr'
import { platform } from '../../app/platform.ts'
import { Button, Dialog, Field, Switch, useConfirm } from '../../ui/index.tsx'
import { once } from '../../ui/once.ts'
import { isLocal, Section, ToCopy } from './parts.tsx'
import { SyncPlace } from './Sync.tsx'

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
    toast(t('The app is connected'))
    setOffer(undefined)
  }, [isUsed])
  return (
    <Section
      title={t('Phone')}
      about={t(
        'Scan a code with the camera of your phone, and both show the same. For the app for Linux, copy an address from the same window.',
      )}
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
              <summary className="cursor-pointer text-muted">
                {t('Without a camera, or on a computer')}
              </summary>
              <div className="mt-2 grid gap-3">
                <p className="leading-relaxed">
                  {t('In the app, open Settings, Sync, Flugpost server and enter this address:')}
                </p>
                <ToCopy
                  text={connectAddress(address, offer.code)}
                  action={t('Copy the address')}
                  done={t('Address copied')}
                />
              </div>
            </details>
          </>
        )}
      </Dialog>
    </Section>
  )
}

/** Everything that signs in to a server: a phone, scripts, other browsers and the person. */
export function Devices() {
  const run = useRun()
  const { data: me } = useData('accounts.me')
  const { data: devices, refetch } = useData('accounts.devices')
  const [name, setName] = useState('')
  const [key, setKey] = useState<string>()
  const [dialog, confirm] = useConfirm()
  const address = new URL('./', location.href).href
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
          onSubmit={once(async () => {
            const result = await run('accounts.addDevice', { name })
            if (!result) return
            setKey(result.key)
            setName('')
            void refetch()
          })}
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
      <Dialog title={t('Your new key')} open={Boolean(key)} stays onClose={() => setKey(undefined)}>
        <p className="text-muted">{t('Copy it now. It is not shown again.')}</p>
        <ToCopy text={key ?? ''} action={t('Copy the key')} done={t('Key copied')} />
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
        onSubmit={once(async () => {
          if ((await run('accounts.changePassword', { current, next, devices })) === false) return
          setCurrent('')
          setNext('')
          // Other browsers were signed out by this.
          void queries.invalidateQueries({ queryKey: ['accounts.devices'] })
          toast(t('Password changed'))
        })}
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
