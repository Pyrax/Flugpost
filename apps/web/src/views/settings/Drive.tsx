import { useData, useRun } from '@flugpost/app/data'
import { shortDate, t } from '@flugpost/app/language'
import { about } from '@flugpost/app/settings'
import { FolderSync } from 'lucide-react'
import { useState } from 'react'
import { Button, Dialog, WebLink } from '../../ui/index.tsx'
import { Section, ToCopy } from './parts.tsx'

/** The address of the drive, see drive.ts of the server. File managers of Linux know it by names of their own. */
const address = () => new URL('./dav', location.href).href
const addressFor = (scheme: string) => address().replace(/^http/, scheme)

/** A phone calls itself Linux or Mac too, but whoever has one at hand wants to connect another device. */
const system = /Android|iPhone|iPad/.test(navigator.userAgent)
  ? undefined
  : ['Windows', 'Mac', 'Linux'].find((name) => navigator.userAgent.includes(name))

/** The articles of a server as a network drive, which every file manager can open without another program. */
export function Drive({ name }: { name: string }) {
  const run = useRun()
  const { refetch } = useData('accounts.devices')
  const [key, setKey] = useState<string>()
  const [isBusy, setBusy] = useState(false)
  const connect = async () => {
    setBusy(true)
    // The day tells it from others of the same kind, for whoever has lost one.
    const parts = [t('Network drive'), system, shortDate(Date.now())]
    const result = await run('accounts.addDevice', { name: parts.filter(Boolean).join(', ') })
    setBusy(false)
    if (!result) return
    setKey(result.key)
    void refetch()
  }
  return (
    <Section
      title={t('Network drive')}
      about={t(
        'Bookmarks, all your feeds and your summaries as Markdown files, one for each article, in the file manager of your computer. New ones appear there by themselves, and nothing has to be installed. The files can be read and copied but not changed. Emails are only there if “Allow AI and connected services” is on for their feed.',
      )}
    >
      <div className="py-3">
        <Button look="solid" busy={isBusy} onClick={connect}>
          <FolderSync className="size-4" /> {t('Connect a computer')}
        </Button>
      </div>
      <Dialog
        title={t('Connect a computer')}
        open={Boolean(key)}
        stays
        onClose={() => setKey(undefined)}
      >
        <p>{t('Address')}</p>
        <ToCopy text={address()} action={t('Copy the address')} done={t('Address copied')} />
        <p>{t('Name: {name}', { name })}</p>
        <p>
          {t(
            'Password for this computer. Copy it now, it is not shown again. Keep it to yourself, because programs can also change your feeds, articles and settings with it.',
          )}
        </p>
        <ToCopy text={key ?? ''} action={t('Copy the password')} done={t('Password copied')} />
        <Steps />
      </Dialog>
    </Section>
  )
}

function Steps() {
  const ways = [
    {
      title: 'Linux, GNOME',
      isHere: system === 'Linux',
      steps: [
        t(
          'Open the settings of the computer, Online Accounts, WebDAV and enter address, name and password. The drive is then in Files, also after a restart.',
        ),
        t('If there is no WebDAV, enter {address} in Files under Other Locations.', {
          address: addressFor('dav'),
        }),
      ],
    },
    {
      title: 'Linux, KDE',
      steps: [
        t('Enter {address} at the top of Dolphin, and drag the folder to Places.', {
          address: addressFor('webdav'),
        }),
      ],
    },
    {
      title: 'Windows',
      isHere: system === 'Windows',
      steps: [
        t(
          'In the Explorer, open This PC, choose Map network drive and enter the address as the folder.',
        ),
        location.protocol === 'http:' &&
          t('Windows needs an address that begins with https://, and this one does not.'),
      ],
    },
    {
      title: 'macOS',
      isHere: system === 'Mac',
      steps: [t('In the Finder, choose Go, Connect to Server and enter the address.')],
    },
  ]
  return (
    <div className="grid gap-2">
      {ways.map(({ title, isHere, steps }) => (
        <details key={title} open={isHere}>
          <summary className="cursor-pointer text-muted">{title}</summary>
          {steps.filter(Boolean).map((step) => (
            <p key={String(step)} className="wrap-anywhere mt-1 leading-relaxed">
              {step}
            </p>
          ))}
        </details>
      ))}
      <WebLink href={`${about.source}/blob/main/docs/markdown.md#a-network-drive`}>
        {t('More about it')}
      </WebLink>
    </div>
  )
}
