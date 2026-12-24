import { useUnsubscribe } from '@flugpost/app/feeds'
import { dayName, duration, number, plural, shortTime, t } from '@flugpost/app/language'
import { spans, useStatistics } from '@flugpost/app/statistics'
import { useState } from 'react'
import { FeedIcon } from '../reading/FeedIcon.tsx'
import { navigate } from '../router.ts'
import { Page } from '../ui/form.tsx'
import { Button, Empty, Group, Loading, Segments, Tap } from '../ui/index.tsx'

type Stats = NonNullable<ReturnType<typeof useStatistics>>

export function Statistics() {
  const [days, setDays] = useState<'7' | '30' | '90'>('30')
  const stats = useStatistics(Number(days))
  const unsubscribe = useUnsubscribe()
  return (
    <Page title={t('Statistics')}>
      <view className="px-5 pt-5">
        <Segments value={days} options={spans()} onChange={setDays} />
      </view>
      {!stats ? (
        <Loading />
      ) : (
        <>
          <view className="flex flex-row gap-6 px-5 pt-6">
            {stats.totals.map(({ label, value }) => (
              <view key={label} className="flex flex-1 flex-col gap-1">
                <text className="font-head text-2xl text-ink leading-head">{value}</text>
                <text className="text-muted text-sm leading-snug">{label}</text>
              </view>
            ))}
          </view>
          {stats.isEmpty ? (
            <Empty
              title={t('Nothing read in this time')}
              text={t(
                'Read a few articles and come back. This page then shows which feeds are worth your time.',
              )}
            />
          ) : (
            <>
              <Days bars={stats.bars} best={stats.best} />
              {stats.drop.length > 0 ? (
                <Group
                  title={t('You never open these')}
                  about={t('Unsubscribing would leave you more time for the rest.')}
                >
                  {stats.drop.map((row) => (
                    <view
                      key={row.feedId}
                      className="flex flex-row items-center gap-3 border-line border-b py-3"
                    >
                      <view className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <text className="text-base text-ink leading-snug">{row.feed.title}</text>
                        <text className="text-muted text-sm">
                          {plural(
                            row.received,
                            '{n} article, none opened',
                            '{n} articles, none opened',
                          )}
                        </text>
                      </view>
                      <Button small onTap={() => void unsubscribe(row.feed)}>
                        {t('Unsubscribe')}
                      </Button>
                    </view>
                  ))}
                </Group>
              ) : null}
              {stats.favor.length > 0 ? (
                <Group
                  title={t('You like these most')}
                  about={`${stats.favor.map(({ feed }) => feed.title).join(', ')}. ${t('Alerts or a folder of their own make sure you miss nothing from them.')}`}
                />
              ) : null}
              <Group title={t('By feed')}>
                {stats.feeds.map((row) => (
                  <Tap
                    key={row.feedId}
                    role="link"
                    onTap={() => navigate({ view: 'feed', id: row.feedId })}
                    className="flex flex-row items-center gap-3.5 border-line border-b py-3"
                  >
                    <FeedIcon feed={row.feed} />
                    <view className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <view className="flex flex-row items-center gap-3">
                        <text className="min-w-0 flex-1 text-base text-ink" text-maxline="1">
                          {row.feed.title}
                        </text>
                        <text className="text-muted text-sm">
                          {t('{opened} of {all}', {
                            opened: number(row.opened),
                            all: number(row.received),
                          })}
                        </text>
                      </view>
                      <view className="flex flex-row items-center gap-3">
                        <view className="flex-1 rounded-full bg-soft" style={{ height: '5px' }}>
                          <view
                            className="rounded-full bg-accent"
                            style={{
                              height: '5px',
                              width: `${(row.opened / stats.mostOpened) * 100}%`,
                            }}
                          />
                        </view>
                        <text className="text-right text-muted text-xs" style={{ width: '4rem' }}>
                          {row.seconds > 0 ? duration(row.seconds) : ''}
                        </text>
                      </view>
                    </view>
                  </Tap>
                ))}
              </Group>
            </>
          )}
        </>
      )}
    </Page>
  )
}

/** One bar for each day, today at the right. */
function Days({ bars, best }: Pick<Stats, 'bars' | 'best'>) {
  const most = Math.max(1, best.opened)
  const gap = bars.length > 60 ? 1 : 2
  return (
    <Group title={t('Articles read each day')}>
      <view
        className="mt-2 flex flex-row items-end border-line border-b"
        style={{ height: '120px' }}
        accessibility-element={true}
        accessibility-label={t('Most articles on {day}: {n}', {
          day: dayName(best.time),
          n: best.opened,
        })}
      >
        {bars.map(({ ago, opened }) => (
          <view
            key={String(ago)}
            className="flex-1 bg-accent"
            style={{
              marginRight: `${gap}px`,
              height: opened ? `${Math.max(3, (opened / most) * 118)}px` : '0px',
            }}
          />
        ))}
      </view>
      <view className="mt-2 flex flex-row justify-between">
        <text className="text-muted text-sm">{shortTime(bars[0]?.time ?? 0)}</text>
        <text className="text-muted text-sm">
          {`${t('Most: {n}', { n: number(best.opened) })}, ${dayName(best.time)}`}
        </text>
        <text className="text-muted text-sm">{t('Today')}</text>
      </view>
    </Group>
  )
}
