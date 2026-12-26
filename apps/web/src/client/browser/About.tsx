import { t } from '@flugpost/app/language'
import { useEffect, useState } from 'react'
import { pathOf } from '../../app/router.ts'
import { Button, useConfirm, WebLink } from '../../ui/index.tsx'
import { Section } from '../../views/settings/parts.tsx'

const limits = [
  'News and alerts only come while this page is open.',
  'Most websites let no page in a browser read them. An app on your phone or computer can, and leaves the news of the last 7 days in your storage for this page.',
  'Mailboxes, folders on this computer and AI programs are only for the apps.',
]

const help = 'https://github.com/Pyrax/Flugpost/blob/main/docs/browser.md'

/** On an iPhone and an iPad, pages on the Home Screen keep their data, and all others lose it after some weeks. */
const isInSafari =
  /iPhone|iPad|Macintosh/.test(navigator.userAgent) &&
  navigator.maxTouchPoints > 1 &&
  !matchMedia('(display-mode: standalone)').matches

/** Said where people choose their storage. */
export const BrowserNote = ({ page }: { page: string }) =>
  page === 'sync' && (
    <p className="my-2 max-w-[62ch] text-[0.9375rem] leading-relaxed">
      {t(
        'Choose the storage that Flugpost on your phone or computer uses. Your feeds and bookmarks then come from there, and the news of the last 7 days once you have opened Flugpost there again.',
      )}{' '}
      <WebLink href={help}>{t('How this works')}</WebLink>
    </p>
  )

function useRoom() {
  const [room, setRoom] = useState<{ isSafe: boolean; size: number }>()
  const look = async () => {
    const [isSafe, { usage = 0 }] = await Promise.all([
      navigator.storage.persisted(),
      navigator.storage.estimate(),
    ])
    setRoom({ isSafe, size: Math.max(1, Math.round(usage / 1_000_000)) })
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: looks once
  useEffect(() => void look(), [])
  return { room, look }
}

/** What people have to know when nothing but their browser keeps their data. */
export function AboutBrowser({ onWipe }: { onWipe: () => Promise<void> }) {
  const { room, look } = useRoom()
  const [isRefused, setRefused] = useState(false)
  const [dialog, confirm] = useConfirm()
  return (
    <>
      <Section
        title={t('Your data')}
        about={
          <>
            {t(
              'Flugpost runs in this browser without a server. A browser can lose what it keeps, so do not leave your data only here. Sync with your own storage, or export everything from time to time.',
            )}
            <span className="mt-1 flex flex-wrap gap-x-4">
              <a href={pathOf({ view: 'settings', id: 'sync' })} className="link">
                {t('Sync')}
              </a>
              <a href={pathOf({ view: 'settings', id: 'data' })} className="link">
                {t('Import and export')}
              </a>
            </span>
          </>
        }
      >
        {room && (
          <p className="max-w-[62ch] text-[0.9375rem] leading-relaxed">
            {room.isSafe
              ? t('The browser keeps it until you delete it. It takes {size} MB.', {
                  size: room.size,
                })
              : t('The browser may delete it when it needs room. It takes {size} MB.', {
                  size: room.size,
                })}{' '}
            {isInSafari &&
              t(
                'Safari deletes it after some weeks without a visit. Add this page to your Home Screen, and it stays.',
              )}
          </p>
        )}
        {room && !room.isSafe && !isInSafari && (
          <div className="mt-3 grid justify-items-start gap-2">
            <Button
              onClick={async () => {
                setRefused(!(await navigator.storage.persist()))
                await look()
              }}
            >
              {t('Ask the browser to keep it')}
            </Button>
            {isRefused && (
              <p role="status" className="text-muted text-sm">
                {t(
                  'The browser said no. Most say yes once you have installed this page or allowed its notifications.',
                )}
              </p>
            )}
          </div>
        )}
      </Section>
      <Section title={t('What only an app or a server can do')}>
        <ul className="grid max-w-[62ch] list-disc gap-1.5 ps-5 text-[0.9375rem] leading-relaxed">
          {limits.map((text) => (
            <li key={text}>{t(text)}</li>
          ))}
        </ul>
        <p className="mt-3">
          <WebLink href={help}>{t('How this works')}</WebLink>
        </p>
      </Section>
      <Section
        title={t('Leave this browser')}
        about={t(
          'Deletes everything that Flugpost has in this browser. Your storage and your other devices keep what they have.',
        )}
      >
        <Button
          onClick={async () => {
            const yes = await confirm({
              title: t('Delete everything in this browser?'),
              text: t(
                'What you have not synced is lost, such as bookmarks and notes that no other device has.',
              ),
              action: t('Delete'),
            })
            if (yes) await onWipe()
          }}
        >
          {t('Delete everything here')}
        </Button>
      </Section>
      {dialog}
    </>
  )
}
