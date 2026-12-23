import type { Feed } from '@flugpost/core'
import { useData } from './data.ts'
import { duration, number, t } from './language.ts'

export const spans = (): ['7' | '30' | '90', string][] => [
  ['7', t('{n} days', { n: 7 })],
  ['30', t('{n} days', { n: 30 })],
  ['90', t('{n} days', { n: 90 })],
]

/** What someone really reads. It is computed from their own marks and never leaves the server or device. */
export function useStatistics(days: number) {
  const { data } = useData('stats.reading', { days }, { keep: true })
  const { data: list } = useData('feeds.list')
  if (!data || !list) return undefined
  const byId = new Map(list.feeds.map((feed) => [feed.id, feed]))
  const feeds = data.feeds.flatMap((row) => {
    const feed = byId.get(row.feedId)
    return feed ? [{ ...row, feed: feed as Feed }] : []
  })
  const sum = (key: 'opened' | 'seconds' | 'bookmarked') =>
    feeds.reduce((total, row) => total + row[key], 0)
  const byDay = new Map(data.daily.map((entry) => [entry.day, entry]))
  const bars = Array.from({ length: days }, (_, index) => {
    const ago = days - 1 - index
    const { opened = 0, seconds = 0 } = byDay.get(ago) ?? {}
    return { ago, time: Date.now() - ago * 86_400_000, opened, seconds }
  })
  return {
    totals: [
      { label: t('Articles read'), value: number(sum('opened')) },
      { label: t('Time spent reading'), value: duration(sum('seconds')) },
      { label: t('Bookmarks'), value: number(sum('bookmarked')) },
    ],
    isEmpty: sum('opened') === 0,
    feeds,
    /** Never opened, although enough has arrived. */
    drop: feeds.filter(({ advice }) => advice === 'drop'),
    favor: feeds.filter(({ advice }) => advice === 'favor'),
    mostOpened: Math.max(1, ...feeds.map(({ opened }) => opened)),
    bars,
    best: bars.reduce((a, b) => (b.opened > a.opened ? b : a)),
  }
}
