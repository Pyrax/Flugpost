import type { Summary, SummaryKind } from '@flugpost/core'
import { useState } from 'react'
import { useRun } from './data.ts'
import { play } from './feedback.ts'
import { fullDate, plural, shortTime, t } from './language.ts'

export const summaryNames: Record<SummaryKind, string> = {
  visit: 'Briefing',
  day: 'Day',
  week: 'Week',
  month: 'Month',
  topic: 'Topic',
}

export type SummaryFilter = 'every' | Exclude<SummaryKind, 'visit'>
export const summaryFilters = (): [SummaryFilter, string][] => [
  ['every', t('All')],
  ['day', t('Day')],
  ['week', t('Week')],
  ['month', t('Month')],
  ['topic', t('Topic')],
]

/** The period a summary covers, such as Wednesday 23 December, or 17 Dec to 23 Dec. */
export function period({
  kind,
  startsAt,
  endsAt,
}: Pick<Summary, 'kind' | 'startsAt' | 'endsAt'>): string {
  const days = (endsAt - startsAt) / 86_400_000
  return kind === 'day' || days <= 1.5
    ? fullDate(endsAt - 60_000)
    : t('{from} to {to}', { from: shortTime(startsAt, 0), to: shortTime(endsAt - 60_000, 0) })
}

/** What a summary is about, when, and how much went into it. A title that is only the date says enough about the time. */
export function factsOf(summary: Summary): string[] {
  const when = period(summary)
  const plain = (text: string) => text.replace(/,/g, '')
  return [
    summary.topic ?? t(summaryNames[summary.kind]),
    ...(plain(summary.title) === plain(when) ? [] : [when]),
    plural(summary.articles, '{n} article', '{n} articles'),
  ]
}

export const sizeOf = ({ articles, sources }: Summary) =>
  [
    plural(articles, '{n} article', '{n} articles'),
    plural(new Set(sources.map(({ outlet }) => outlet)).size, '{n} outlet', '{n} outlets'),
  ].join(', ')

export const lengths = (): ['day' | 'week' | 'month', string][] => [
  ['day', t('Last day')],
  ['week', t('Last week')],
  ['month', t('Last month')],
]

/** Asks for a summary right now. */
export function useNewSummary() {
  const run = useRun()
  const [form, setForm] = useState({ period: 'day' as 'day' | 'week' | 'month', topic: '' })
  const [busy, setBusy] = useState(false)
  return {
    ...form,
    change: (patch: Partial<typeof form>) => setForm((now) => ({ ...now, ...patch })),
    busy,
    async write(): Promise<string | undefined> {
      setBusy(true)
      const summary = await run('summaries.create', {
        period: form.period,
        topic: form.topic.trim() || undefined,
      })
      setBusy(false)
      if (summary) play('news')
      return summary ? summary.id : undefined
    },
  }
}
