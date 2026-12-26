import { useUnsubscribe } from '@flugpost/app/feeds'
import { number, t } from '@flugpost/app/language'
import { useSettings } from '@flugpost/app/settings'
import { useKeep, useStatistics, useWatch } from '@flugpost/app/statistics'
import type { ReactNode } from 'react'
import { askToNotify } from '../app/notify.ts'
import { pathOf } from '../app/router.ts'
import { FeedIcon } from '../reading/FeedIcon.tsx'
import { Button, Empty } from '../ui/index.tsx'
import { Waiting } from '../ui/Waiting.tsx'

type Stats = NonNullable<ReturnType<typeof useStatistics>>
type Row = Stats['feeds'][number]

/** Helps to decide which feeds to drop, and which to follow more closely. */
export function Statistics() {
  const stats = useStatistics()
  const unsubscribe = useUnsubscribe()
  const keep = useKeep()
  const watch = useWatch()
  const { settings } = useSettings()
  if (!stats) return <Waiting for={['stats.reading', 'feeds.list']} />
  if (stats.isEmpty)
    return (
      <Empty title={t('Nothing here yet')}>
        {t('This page shows how much your feeds send, and which of them you could drop.')}{' '}
        {stats.feeds.length > 0 &&
          t(
            'It counts what they publish from the day you follow them, so it fills in the next days.',
          )}
      </Empty>
    )
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-10">
      {stats.drop.length > 0 && (
        <Advice
          title={t('Hardly opened')}
          about={t('Unsubscribing makes the rest easier to find.')}
          rows={stats.drop}
        >
          {({ feed }) => (
            <>
              <Button small look="quiet" onClick={() => void keep(feed)}>
                {t('Keep')}
              </Button>
              <Button small onClick={() => void unsubscribe(feed)}>
                {t('Unsubscribe')}
              </Button>
            </>
          )}
        </Advice>
      )}
      {stats.favor.length > 0 && (
        <Advice
          title={t('Mostly opened')}
          about={t('Small feeds are easy to miss. An alert tells you when something new arrives.')}
          rows={stats.favor}
        >
          {({ feed }) => (
            <Button
              small
              onClick={async () => {
                const isWatched = await watch(feed)
                if (isWatched && settings?.notifications.channels.includes('app'))
                  await askToNotify()
              }}
            >
              {t('Alert me')}
            </Button>
          )}
        </Advice>
      )}
      <Amounts {...stats} />
    </div>
  )
}

function Advice({
  title,
  about,
  rows,
  children,
}: {
  title: string
  about: string
  rows: Row[]
  children: (row: Row) => ReactNode
}) {
  return (
    <section>
      <h2 className="head text-xl">{title}</h2>
      <p className="mt-1 mb-1 text-[0.9375rem] text-muted">{about}</p>
      {rows.map((row) => (
        <div key={row.feed.id} className="feed-row flex-wrap">
          <a
            href={pathOf({ view: 'feed', id: row.feed.id })}
            className="flex min-w-[min(100%,10rem)] flex-1 items-center gap-3"
          >
            <FeedIcon feed={row.feed} />
            <span className="wrap-anywhere min-w-0">
              <span className="block font-medium">{row.feed.title}</span>
              <span className="block text-muted text-sm">{row.about}</span>
            </span>
          </a>
          <div className="ms-auto flex flex-none gap-1.5">{children(row)}</div>
        </div>
      ))}
    </section>
  )
}

/** One bar for each feed: everything it sent, and inside of it what was opened. */
function Amounts({ feeds, most, half, days }: Stats) {
  return (
    <section>
      <h2 className="head text-xl">{t('What your feeds send')}</h2>
      <p className="mt-1 mb-3 text-[0.9375rem] text-muted">
        {t('Last {n} days, or since you added the feed.', { n: days })} {half}
      </p>
      <table className="stats-table">
        <thead>
          <tr>
            <th scope="col">{t('Feed')}</th>
            <th scope="col">
              <span className="stats-key">{t('Received')}</span>
            </th>
            <th scope="col">
              <span className="stats-key stats-opened">{t('Opened')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {feeds.map(({ feed, received, opened }) => (
            <tr key={feed.id}>
              <th scope="row" className="whole-line">
                <a
                  href={pathOf({ view: 'feed', id: feed.id })}
                  className="flex items-center gap-2.5 hover:underline"
                >
                  <FeedIcon feed={feed} />
                  <span className="wrap-anywhere min-w-0">{feed.title}</span>
                </a>
                <span
                  aria-hidden
                  className="stats-bar"
                  style={{ width: `${(received / most) * 100}%` }}
                >
                  {opened > 0 && (
                    <span
                      className="stats-opened"
                      style={{ width: `${(opened / received) * 100}%` }}
                    />
                  )}
                </span>
              </th>
              <td>{number(received)}</td>
              <td>{number(opened)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
