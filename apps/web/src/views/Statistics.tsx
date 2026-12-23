import { useData, useRun } from '@flugpost/app/data'
import { duration, number, plural, shortTime, t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { FeedStats } from '@flugpost/core'
import { useState } from 'react'
import { pathOf } from '../app/router.ts'
import { FeedIcon } from '../reading/Tree.tsx'
import { Button, Empty, Loading, Segments } from '../ui/index.tsx'

/** What someone really reads. It is computed from their own marks and never leaves the server or device. */
export function Statistics() {
  const [days, setDays] = useState<'7' | '30' | '90'>('30')
  const { data } = useData('stats.reading', { days: Number(days) }, { keep: true })
  const { data: list } = useData('feeds.list')
  const run = useRun()
  if (!data || !list) return <Loading />
  const feeds = new Map(list.feeds.map((feed) => [feed.id, feed]))
  const known = data.feeds.filter(({ feedId }) => feeds.has(feedId))
  const opened = known.reduce((sum, row) => sum + row.opened, 0)
  const seconds = known.reduce((sum, row) => sum + row.seconds, 0)
  const drop = known.filter(({ advice }) => advice === 'drop')
  const favor = known.filter(({ advice }) => advice === 'favor')
  const most = Math.max(1, ...known.map((row) => row.opened))
  const name = (row: FeedStats) => feeds.get(row.feedId)?.title ?? ''

  const unsubscribe = async (row: FeedStats) => {
    if ((await run('feeds.remove', { id: row.feedId })) === false) return
    toast(t('{name} removed', { name: name(row) }), {
      undo: () => void run('feeds.restore', { id: row.feedId }),
    })
  }

  return (
    <div className="grid gap-9">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <dl className="flex flex-wrap gap-x-10 gap-y-3">
          {[
            [t('Articles read'), number(opened)],
            [t('Time spent reading'), duration(seconds)],
            [t('Bookmarks'), number(known.reduce((sum, row) => sum + row.bookmarked, 0))],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted text-sm">{label}</dt>
              <dd className="head text-3xl tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <Segments
          label={t('Time')}
          value={days}
          options={[
            ['7', t('{n} days', { n: 7 })],
            ['30', t('{n} days', { n: 30 })],
            ['90', t('{n} days', { n: 90 })],
          ]}
          onChange={setDays}
        />
      </div>
      {opened === 0 ? (
        <Empty title={t('Nothing read in this time')}>
          {t(
            'Read a few articles and come back. This page then shows which feeds are worth your time.',
          )}
        </Empty>
      ) : (
        <>
          <Days days={Number(days)} daily={data.daily} />
          {drop.length > 0 && (
            <section>
              <h2 className="head text-xl">{t('You never open these')}</h2>
              <p className="mt-1 text-muted text-[0.9375rem]">
                {t('Unsubscribing would leave you more time for the rest.')}
              </p>
              {drop.map((row) => (
                <div key={row.feedId} className="feed-row">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{name(row)}</div>
                    <div className="text-muted text-sm">
                      {plural(
                        row.received,
                        '{n} article, none opened',
                        '{n} articles, none opened',
                      )}
                    </div>
                  </div>
                  <Button small onClick={() => void unsubscribe(row)}>
                    {t('Unsubscribe')}
                  </Button>
                </div>
              ))}
            </section>
          )}
          {favor.length > 0 && (
            <section>
              <h2 className="head text-xl">{t('You like these most')}</h2>
              <p className="mt-1 text-muted text-[0.9375rem]">
                {favor.map(name).join(', ')}.{' '}
                {t('Alerts or a folder of their own make sure you miss nothing from them.')}
              </p>
            </section>
          )}
          <section>
            <h2 className="head mb-2 text-xl">{t('By feed')}</h2>
            <table className="stats-table">
              <thead>
                <tr>
                  <th scope="col">{t('Feed')}</th>
                  <th scope="col">{t('Opened')}</th>
                  <th scope="col">{t('Received')}</th>
                  <th scope="col">{t('Time')}</th>
                </tr>
              </thead>
              <tbody>
                {known.map((row) => {
                  const feed = feeds.get(row.feedId)
                  return (
                    <tr key={row.feedId}>
                      <th scope="row">
                        <a
                          href={pathOf({ view: 'feed', id: row.feedId })}
                          className="flex items-center gap-2.5 hover:underline"
                        >
                          {feed && <FeedIcon feed={feed} />}
                          <span className="min-w-0 truncate">{name(row)}</span>
                        </a>
                      </th>
                      <td>
                        <span className="flex items-center gap-3">
                          <span className="w-7 text-end">{number(row.opened)}</span>
                          <span aria-hidden className="h-2 min-w-0 flex-1">
                            <span
                              className="block h-full rounded-[1px] bg-accent"
                              style={{ width: `${(row.opened / most) * 100}%` }}
                            />
                          </span>
                        </span>
                      </td>
                      <td>{number(row.received)}</td>
                      <td className="whitespace-nowrap">
                        {row.seconds > 0 ? duration(row.seconds) : ''}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  )
}

/** One bar for each day, today at the right. */
function Days({
  days,
  daily,
}: {
  days: number
  daily: { day: number; opened: number; seconds: number }[]
}) {
  const byDay = new Map(daily.map((entry) => [entry.day, entry]))
  const most = Math.max(1, ...daily.map(({ opened }) => opened))
  const bars = Array.from({ length: days }, (_, index) => {
    const ago = days - 1 - index
    const time = Date.now() - ago * 86_400_000
    return { ago, time, opened: byDay.get(ago)?.opened ?? 0, seconds: byDay.get(ago)?.seconds ?? 0 }
  })
  const best = bars.reduce((a, b) => (b.opened > a.opened ? b : a))
  return (
    <figure>
      <figcaption className="head mb-3 text-xl">{t('Articles read each day')}</figcaption>
      <div
        role="img"
        aria-label={t('Most articles on {day}: {n}', { day: shortTime(best.time), n: best.opened })}
        className="flex h-32 items-end gap-[2px] border-line border-b"
      >
        {bars.map(({ ago, time, opened, seconds }) => (
          <div
            key={ago}
            className="group flex h-full min-w-0 flex-1 items-end"
            title={`${shortTime(time)}: ${plural(opened, '{n} article', '{n} articles')}, ${duration(seconds)}`}
          >
            <div
              className="w-full rounded-t-[2px] bg-accent group-hover:bg-ink"
              style={{ height: opened ? `max(3px, ${(opened / most) * 100}%)` : 0 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-muted text-sm">
        <span>{shortTime(bars[0]?.time ?? 0)}</span>
        <span>
          {t('Most: {n}', { n: number(best.opened) })}, {shortTime(best.time)}
        </span>
        <span>{t('Today')}</span>
      </div>
    </figure>
  )
}
