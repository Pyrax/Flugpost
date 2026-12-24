import { useData, useRun } from './data.ts'
import { number, plural, t } from './language.ts'
import { toast } from './toast.ts'

/** What each feed sends and how much of it someone opens. It is computed from their own marks, for them alone. */
export function useStatistics() {
  const { data } = useData('stats.reading')
  const { data: list } = useData('feeds.list')
  if (!data || !list) return undefined
  const byId = new Map(list.feeds.map((feed) => [feed.id, feed]))
  const feeds = data.feeds.flatMap(({ feedId, received, opened, advice }) => {
    const feed = byId.get(feedId)
    if (!feed) return []
    const about = `${plural(received, '{n} article', '{n} articles')}, ${opened ? t('{n} opened', { n: number(opened) }) : t('none opened')}`
    return [{ feed, received, opened, advice, about }]
  })
  return {
    days: data.days,
    /** The loudest first. */
    feeds,
    most: Math.max(1, ...feeds.map(({ received }) => received)),
    /** They fill the lists, and hardly anything of them is opened. After a decision, the next one moves up. */
    drop: feeds.filter(({ advice }) => advice === 'drop').slice(0, 5),
    favor: feeds
      .filter(({ advice }) => advice === 'favor')
      .sort((a, b) => b.opened / b.received - a.opened / a.received)
      .slice(0, 3),
    half: halfOf(feeds.map(({ received }) => received)),
    isEmpty: feeds.every(({ received }) => received === 0),
  }
}

/** How few feeds send more than half of everything. It is only worth saying when they are a small part. */
export function halfOf(received: number[]): string {
  const total = received.reduce((sum, count) => sum + count, 0)
  let sum = 0
  const few = received.findIndex((count) => {
    sum += count
    return sum > total / 2
  })
  if (total < 50 || (few + 1) * 3 > received.length) return ''
  return few === 0
    ? t('More than half came from one of {all} feeds.', {
        all: received.length,
      })
    : t('More than half came from {n} of {all} feeds.', {
        n: few + 1,
        all: received.length,
      })
}

/** Ends the advice for a feed. */
export function useKeep() {
  const run = useRun()
  const set = (id: string, keep: boolean) => run('feeds.update', { id, options: { keep } })
  return async ({ id, title }: { id: string; title: string }) => {
    if ((await set(id, true)) === false) return
    toast(t('{name} stays', { name: title }), { undo: () => void set(id, false) })
  }
}

/** Tells about everything a feed brings from now on. */
export function useWatch() {
  const run = useRun()
  return async ({ id, title }: { id: string; title: string }) => {
    const spec = { terms: [], feeds: [id] }
    const rule = await run('rules.save', { kind: 'alert', name: title.slice(0, 80), spec })
    if (!rule) return false
    toast(t('Alert added for {name}', { name: title }), {
      undo: () => void run('rules.remove', { id: rule.id }),
    })
    return true
  }
}
