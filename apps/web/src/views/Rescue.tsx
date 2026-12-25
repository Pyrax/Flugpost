import { messageOf } from '@flugpost/app/data'
import { plural, t } from '@flugpost/app/language'
import { storageTrouble } from '@flugpost/core/db'
import type { Rescued } from '@flugpost/core/rescue'
import { type ReactNode, useState } from 'react'
import { platform } from '../app/platform.ts'
import { pathOf } from '../app/router.ts'
import { damage } from '../client/damage.ts'
import { finish, NoRoom, rescue } from '../client/rescue.ts'
import { Button, Empty } from '../ui/index.tsx'
import { takeFocus } from './settings/parts.tsx'

/** Starts Flugpost again, on a page of the settings or on Home. */
function open(id?: 'sync' | 'data'): void {
  damage.forget()
  if (id) {
    // Without any feeds, the welcome would come first.
    localStorage.setItem('flugpost:started', 'yes')
    location.hash = pathOf({ view: 'settings', id })
  }
  location.reload()
}

const WaysBack = () => (
  <>
    <Button onClick={() => open('sync')}>{t('Set up syncing')}</Button>
    <Button onClick={() => open('data')}>{t('Import a backup')}</Button>
  </>
)

/** What else someone can do. Leaving in the middle would lose the rest, but a rescue that never works locks nobody out. */
function WayOut({
  found,
  error,
  onError,
}: {
  found?: string
  error?: unknown
  onError: (error: unknown) => void
}) {
  if (error instanceof NoRoom) return <Button onClick={() => open()}>{t('Not now')}</Button>
  if (error && storageTrouble(error) !== 'full')
    return (
      <Button onClick={() => void finish().then(() => open(), onError)}>{t('Begin anew')}</Button>
    )
  if (error || found === 'half') return null
  return <Button onClick={() => open()}>{t(found ? 'Not now' : 'Try again')}</Button>
}

function why(error: unknown): string {
  const said = storageTrouble(error) ? messageOf(error) : t('This did not work.')
  return error instanceof NoRoom
    ? `${said} ${t('Saving your data takes about {n} MB.', { n: error.megabytes })}`
    : said
}

/** What the app on a device shows when its database is damaged. Nothing happens to the file before someone wants it. */
export function Rescue() {
  const [found] = useState(damage.now)
  const [isBusy, setBusy] = useState(false)
  const [result, setResult] = useState<Rescued>()
  const [error, setError] = useState<unknown>()
  const start = async () => {
    setBusy(true)
    setError(undefined)
    await rescue().then(setResult, setError)
    setBusy(false)
  }
  if (result) return <Done result={result} />
  const isPhone = platform().kind === 'phone'
  if (found === 'gone')
    return (
      <Page
        title={t('Your feeds are gone')}
        action={<WaysBack />}
        also={<Button onClick={() => open()}>{t('Begin anew')}</Button>}
      >
        {t(
          isPhone
            ? 'The file with your feeds and articles is empty or missing on this phone. With a backup or another device that syncs, most of it comes back.'
            : 'The file with your feeds and articles is empty or missing on this computer. With a backup or another device that syncs, most of it comes back.',
        )}
      </Page>
    )
  const isHalf = found === 'half'
  return (
    <Page
      title={t('Your data is damaged')}
      action={
        <Button look="solid" busy={isBusy} onClick={() => void start()}>
          {t(isHalf || error ? 'Go on' : 'Save what can be read')}
        </Button>
      }
      also={isBusy ? undefined : <WayOut found={found} error={error} onError={setError} />}
    >
      {isBusy
        ? t('Saving what can still be read. This can take some minutes, so leave Flugpost open.')
        : error
          ? `${why(error)} ${t('Nothing is lost, and you can go on from here.')}`
          : isHalf
            ? t('Flugpost has not saved everything yet that can still be read.')
            : t(
                isPhone
                  ? 'A part of the file with your feeds and articles cannot be read any more. Flugpost can save the rest in a new file. The damaged one stays on this phone for a month.'
                  : 'A part of the file with your feeds and articles cannot be read any more. Flugpost can save the rest in a new file. The damaged one stays on this computer for a month.',
              )}
    </Page>
  )
}

function Done({ result }: { result: Rescued }) {
  const { feeds, articles, bookmarks, isWhole, syncs } = result
  const isEmpty = feeds + articles + bookmarks === 0
  const title = isEmpty
    ? 'Nothing could be read any more'
    : isWhole
      ? 'Everything is back'
      : 'Flugpost works again'
  return (
    <Page
      title={t(title)}
      action={
        <>
          <Button look="solid" ref={takeFocus} onClick={() => open()}>
            {t(isEmpty ? 'Begin anew' : 'Open Flugpost')}
          </Button>
          {!isWhole && !syncs && <WaysBack />}
        </>
      }
    >
      {!isEmpty &&
        `${t('Saved: {feeds}, {articles} and {bookmarks}.', {
          feeds: plural(feeds, '{n} feed', '{n} feeds'),
          articles: plural(articles, '{n} article', '{n} articles'),
          bookmarks: plural(bookmarks, '{n} bookmark', '{n} bookmarks'),
        })} `}
      {!isWhole &&
        t(
          syncs
            ? 'What is missing comes back from your other devices with the next sync.'
            : isEmpty
              ? 'Your feeds and bookmarks come back with a backup or another device that syncs.'
              : 'What is missing comes back with a backup or another device that syncs.',
        )}
    </Page>
  )
}

const Page = ({
  title,
  action,
  also,
  children,
}: {
  title: string
  action: ReactNode
  also?: ReactNode
  children: ReactNode
}) => (
  <main className="grid h-full place-items-center" aria-live="polite">
    <Empty
      title={title}
      action={
        <>
          {action}
          {also}
        </>
      }
    >
      {children}
    </Empty>
  </main>
)
