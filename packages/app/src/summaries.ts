import type { Summary, SummaryKind } from '@flugpost/core'
import { useState } from 'react'
import { useRun } from './data.ts'
import { play } from './feedback.ts'
import { clock, fullDate, plural, shortDate, t } from './language.ts'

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
function period({ kind, startsAt, endsAt }: Pick<Summary, 'kind' | 'startsAt' | 'endsAt'>): string {
  const days = (endsAt - startsAt) / 86_400_000
  return kind === 'day' || days <= 1.5
    ? fullDate(endsAt - 60_000)
    : t('{from} to {to}', { from: shortDate(startsAt), to: shortDate(endsAt - 60_000) })
}

/** What a summary is about, when, and how much went into it. The title of a day or a week is its date already. */
export function factsOf(summary: Summary): string[] {
  const when = period(summary)
  const plain = (text: string) => text.replace(/,/g, '')
  return [
    summary.topic ?? t(summaryNames[summary.kind]),
    ...(summary.kind === 'week' || plain(summary.title) === plain(when) ? [] : [when]),
    ...(summary.kind === 'day' ? [clock(summary.createdAt)] : []),
    plural(summary.articles, '{n} article', '{n} articles'),
  ]
}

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
