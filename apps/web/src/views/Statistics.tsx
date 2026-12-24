import { useUnsubscribe } from '@flugpost/app/feeds'
import { dayName, duration, number, plural, shortTime, t } from '@flugpost/app/language'
import { spans, useStatistics } from '@flugpost/app/statistics'
import { useState } from 'react'
import { pathOf } from '../app/router.ts'
import { FeedIcon } from '../reading/Tree.tsx'
import { Button, Empty, Loading, Segments } from '../ui/index.tsx'

type Stats = NonNullable<ReturnType<typeof useStatistics>>

/** What someone really reads. It is computed from their own marks and never leaves the server or device. */
export function Statistics() {
  const [days, setDays] = useState<'7' | '30' | '90'>('30')
  const stats = useStatistics(Number(days))
  const unsubscribe = useUnsubscribe()
  if (!stats) return <Loading />
  const { totals, feeds, drop, favor, mostOpened } = stats
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-9">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <dl className="flex flex-wrap gap-x-10 gap-y-3">
          {totals.map(({ label, value }) => (
            <div key={label}>
              <dt className="text-muted text-sm">{label}</dt>
              <dd className="head text-3xl tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <Segments label={t('Time')} value={days} options={spans()} onChange={setDays} />
      </div>
      {stats.isEmpty ? (
        <Empty title={t('Nothing read in this time')}>
          {t(
            'Read a few articles and come back. This page then shows which feeds are worth your time.',
          )}
        </Empty>
      ) : (
        <>
          <Days bars={stats.bars} best={stats.best} />
          {drop.length > 0 && (
            <section>
              <h2 className="head text-xl">{t('You never open these')}</h2>
              <p className="mt-1 text-muted text-[0.9375rem]">
                {t('Unsubscribing would leave you more time for the rest.')}
              </p>
              {drop.map((row) => (
                <div key={row.feedId} className="feed-row">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{row.feed.title}</div>
                    <div className="text-muted text-sm">
                      {plural(
                        row.received,
                        '{n} article, none opened',
                        '{n} articles, none opened',
                      )}
                    </div>
                  </div>
                  <Button small onClick={() => void unsubscribe(row.feed)}>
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
                {favor.map(({ feed }) => feed.title).join(', ')}.{' '}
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
                {feeds.map((row) => {
                  return (
                    <tr key={row.feedId}>
                      <th scope="row">
                        <a
                          href={pathOf({ view: 'feed', id: row.feedId })}
                          className="flex items-center gap-2.5 hover:underline"
                        >
                          <FeedIcon feed={row.feed} />
                          <span className="min-w-0 truncate">{row.feed.title}</span>
                        </a>
                      </th>
                      <td>
                        <span className="flex items-center gap-3">
                          <span className="w-7 text-end">{number(row.opened)}</span>
                          <span aria-hidden className="h-2 min-w-0 flex-1">
                            <span
                              className="block h-full rounded-[1px] bg-accent"
                              style={{ width: `${(row.opened / mostOpened) * 100}%` }}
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
function Days({ bars, best }: Pick<Stats, 'bars' | 'best'>) {
  const most = Math.max(1, best.opened)
  return (
    <figure>
      <figcaption className="head mb-3 text-xl">{t('Articles read each day')}</figcaption>
      <div
        role="img"
        aria-label={t('Most articles on {day}: {n}', { day: dayName(best.time), n: best.opened })}
        className="flex h-32 items-end gap-[2px] border-line border-b"
      >
        {bars.map(({ ago, time, opened, seconds }) => (
          <div
            key={ago}
            className="group flex h-full min-w-0 flex-1 items-end"
            title={`${dayName(time)}: ${plural(opened, '{n} article', '{n} articles')}, ${duration(seconds)}`}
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
          {t('Most: {n}', { n: number(best.opened) })}, {dayName(best.time)}
        </span>
        <span>{t('Today')}</span>
      </div>
    </figure>
  )
}
