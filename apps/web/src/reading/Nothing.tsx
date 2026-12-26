import { useData } from '@flugpost/app/data'
import { editedFolder } from '@flugpost/app/folders'
import { t } from '@flugpost/app/language'
import { onlyUnread, searchExamples, useEmptyReason, useSearchHint } from '@flugpost/app/lists'
import { useWaitsForWifi } from '@flugpost/app/pictures'
import { ruleAbout } from '@flugpost/app/rule-about'
import { useRules } from '@flugpost/app/rules'
import { swipes } from '@flugpost/app/swipes'
import { Suspense } from 'react'
import { hidesRead } from '../app/beside.ts'
import { LeftFeed } from '../app/parts.tsx'
import { isTouch } from '../app/platform.ts'
import { isIncoming, navigate, pathOf, type Route } from '../app/router.ts'
import { Button, Empty } from '../ui/index.tsx'
import { Broken, Fetching } from './trouble.tsx'

/** The settings say what swiping to each side does. */
function howToBookmark() {
  const { left, right } = swipes.get()
  if (!isTouch()) return 'Press s or the bookmark button in an article.'
  if (left === 'bookmark')
    return 'Swipe an article to the left, or tap the bookmark while you read.'
  if (right === 'bookmark')
    return 'Swipe an article to the right, or tap the bookmark while you read.'
  return 'Tap the bookmark while you read.'
}

/** Says why a list is empty, and what to do about it. */
export function NothingHere({ route }: { route: Route }) {
  const { isWaiting, isEmptyFolder, isLeft, isGone, broken } = useEmptyReason(route)
  const isFiltered = onlyUnread.use()
  const waitsForWifi = useWaitsForWifi()
  const { data } = useData('feeds.list')
  if (data?.feeds.length === 0 && ['unread', 'all', 'folder'].includes(route.view))
    return (
      <Empty
        title={t('No feeds yet')}
        action={
          <Button look="solid" onClick={() => navigate({ view: 'feeds', id: 'discover' })}>
            {t('Discover feeds')}
          </Button>
        }
      >
        {t('Follow a few websites, and their new articles appear here.')}
      </Empty>
    )
  if (isGone) return <GoneFolder />
  if (isEmptyFolder)
    return (
      <Empty
        title={t('This folder is empty')}
        action={
          <Button look="solid" onClick={() => editedFolder.set({ id: route.id })}>
            {t('Choose feeds')}
          </Button>
        }
      />
    )
  if (isLeft)
    return (
      <Suspense>
        <LeftFeed id={route.id ?? ''} />
      </Suspense>
    )
  if (isIncoming(route.view) && route.view !== 'alerts') {
    if (isWaiting) return <Fetching />
    if (broken.length > 0) return <Broken broken={broken} />
  }
  if (isFiltered && (route.view === 'feed' || route.view === 'folder'))
    return (
      <Empty
        title={t('All read')}
        action={
          <Button onClick={() => onlyUnread.set(false)}>{t('Show read articles too')}</Button>
        }
      />
    )
  switch (route.view) {
    case 'unread':
      return (
        <Empty
          title={t('All read')}
          action={
            <Button onClick={() => navigate({ view: 'all' })}>{t('Show all articles')}</Button>
          }
        >
          {t(
            waitsForWifi
              ? 'New articles wait for Wi-Fi. Pull the page down to load them now.'
              : 'New articles appear here as they arrive.',
          )}
        </Empty>
      )
    case 'bookmarks':
      if (route.id === 'notes')
        return (
          <Empty title={t('No notes yet')}>
            {t(
              isTouch()
                ? 'Open an article, tap the three dots and write down what matters to you.'
                : 'Press n in an article and write down what matters to you.',
            )}
          </Empty>
        )
      return (
        <Empty title={t('No bookmarks yet')}>
          {t(howToBookmark())} {t('Bookmarks stay, even when their feed is gone.')}
        </Empty>
      )
    case 'alerts':
      return <NoAlerts />
    case 'search':
      return route.id ? <NothingFound search={route.id} /> : <SearchHelp />
    case 'folder':
      return <Empty title={t('No articles yet')}>{t('Its feeds have not sent any.')}</Empty>
    default:
      return <Empty title={t('No articles yet')}>{t('This feed has not sent any.')}</Empty>
  }
}

/** Without this, whoever has just set up an alert would read that there is none. */
function NoAlerts() {
  const alerts = useRules('alert')
  if (!alerts) return null
  // There a new one stands in the list afterwards, and can be changed.
  const showAlerts = () => navigate({ view: 'settings', id: 'notifications' })
  if (alerts.length > 0)
    return (
      <Empty
        title={t('No matches yet')}
        action={<Button onClick={showAlerts}>{t('Show my alerts')}</Button>}
      >
        {t(
          alerts.some(({ rule }) => rule.enabled)
            ? 'What matches one of your alerts appears here.'
            : 'All your alerts are paused.',
        )}
      </Empty>
    )
  return (
    <Empty
      title={t('No alerts')}
      action={
        <Button
          onClick={() => {
            showAlerts()
            ruleAbout.set({ kind: 'alert' })
          }}
        >
          {t('Set up an alert')}
        </Button>
      }
    >
      {t('Name the words that matter to you, and Flugpost tells you at once when they come up.')}
    </Empty>
  )
}

const NothingFound = ({ search }: { search: string }) => (
  <Empty title={t('Nothing found')}>
    {useSearchHint(search) ?? t('Try fewer or shorter words.')}
  </Empty>
)

const GoneFolder = () => (
  <Empty
    title={t('This folder is gone')}
    action={
      <Button
        onClick={() => {
          hidesRead.set(false)
          navigate({ view: 'feeds' })
        }}
      >
        {t('Show all feeds')}
      </Button>
    }
  />
)

const SearchHelp = () => (
  <div className="px-5 py-6">
    <h2 className="head text-lg">{t('Search titles, texts, outlets and your notes')}</h2>
    <p className="mt-1">{t('Type one or more words, such as night trains.')}</p>
    <h3 className="mt-6 font-semibold text-[0.9375rem]">{t('To search more exactly')}</h3>
    <dl className="mt-2 grid gap-2.5 text-[0.9375rem]">
      {searchExamples.map(([example, meaning]) => (
        <div key={example}>
          <dt>
            <a
              className="font-medium underline decoration-line underline-offset-4 hover:decoration-current"
              href={pathOf({ view: 'search', id: example })}
            >
              {example}
            </a>
          </dt>
          <dd className="text-muted text-sm">{t(meaning)}</dd>
        </div>
      ))}
    </dl>
  </div>
)
