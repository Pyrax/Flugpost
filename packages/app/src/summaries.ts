import {
  asWords,
  type Settings,
  type Source,
  type Summary,
  type SummaryKind,
  withoutAddresses,
} from '@flugpost/core'
import { useState } from 'react'
import { useRun } from './data.ts'
import { useKept } from './drafts.ts'
import { play } from './feedback.ts'
import { clock, clockAt, fullDate, needsYear, plural, shortDate, t } from './language.ts'

const summaryNames: Record<SummaryKind, string> = {
  visit: 'Briefing',
  day: 'Day',
  week: 'Week',
  month: 'Month',
  topic: 'Topic',
}

const teaserNames: Record<SummaryKind, string> = {
  visit: 'Briefing',
  day: 'Summary of the day',
  week: 'Summary of the week',
  month: 'Summary of the month',
  topic: 'Summary about a topic, {date}',
}
/** The title of the others says already when they are from. */
export const teaserName = ({ kind, endsAt }: Pick<Summary, 'kind' | 'endsAt'>) =>
  t(teaserNames[kind], { date: shortDate(endsAt - 60_000) })

export type SummaryFilter = 'every' | Exclude<SummaryKind, 'visit'>
export const summaryFilters = (): [SummaryFilter, string][] => [
  ['every', t('All')],
  ['day', t('Day')],
  ['week', t('Week')],
  ['month', t('Month')],
  ['topic', t('Topic')],
]

/** The period a summary covers, such as Wednesday 23 December, 23 Dec 2025, or 17 Dec to 23 Dec. */
function period({ kind, startsAt, endsAt }: Summary): string {
  const days = (endsAt - startsAt) / 86_400_000
  const last = endsAt - 60_000
  if (kind === 'day' || days <= 1.5) return needsYear(last) ? shortDate(last) : fullDate(last)
  return t('{from} to {to}', { from: shortDate(startsAt), to: shortDate(last) })
}

/** What kind a summary is, when, and how much went into it. The title of a day or a week is its date already, without the year. */
export function factsOf(summary: Summary): string[] {
  const when = period(summary)
  // Some regions say December 24 and not 24 December.
  const plain = (text: string) => text.replace(/,/g, '').split(' ').sort().join(' ')
  return [
    t(summaryNames[summary.kind]),
    ...((summary.kind === 'week' && !needsYear(summary.startsAt)) ||
    plain(summary.title) === plain(when)
      ? []
      : [when]),
    ...(summary.kind === 'day' ? [clock(summary.endsAt)] : []),
    plural(summary.articles, '{n} article', '{n} articles'),
  ]
}

/** The sources that the text refers to, and the others. An AI gets more articles than it needs. */
export function sourcesOf({ content, sources }: Pick<Summary, 'content' | 'sources'>) {
  const cites = [...content.matchAll(/\[([\d\s,]+)\]/g)]
  const named = new Set(cites.flatMap(([, list = '']) => list.split(',').map(Number)))
  const isNamed = (source: Source) => named.has(sources.indexOf(source) + 1)
  return { named: sources.filter(isNamed), others: sources.filter((it) => !isNamed(it)) }
}

/**
 * What goes to somebody else: only the words, without the marks of Markdown and the numbers of the sources. The app shows
 * no link by an AI, so none is passed on.
 */
export const toShare = ({ title, content }: Pick<Summary, 'title' | 'content'>) => ({
  title,
  text: asWords(
    withoutAddresses(content.replace(/\s*\[[\d\s,]+\]/g, '')).replace(/^#+ |\*\*/gm, ''),
  ),
})

/** Whether a summary of this kind comes on a day. There is only one of each, also when its time changes later. */
function isDue(
  { daily, weekly, monthly, topics }: Settings['digests'],
  day: Date,
  written: string[],
) {
  // Such as day-2026-12-24, see writeDueSummaries in the engine.
  const isMissing = (what: string) => !written.includes(`${what}-${day.toLocaleDateString('sv')}`)
  return {
    day: daily && isMissing('day'),
    week: weekly && day.getDay() === 1 && isMissing('week'),
    month: monthly && day.getDate() === 1 && isMissing('month'),
    topic: topics.some((topic) => isMissing(`topic-${topic.toLowerCase()}`)),
  }
}

/** When the next summary writes itself, or nothing when none does. */
export function nextSummary(
  digests: Settings['digests'],
  filter: SummaryFilter,
  now: number,
  /** The ids of those that are there already. */
  written: string[] = [],
): Date | undefined {
  const [hours = 0, minutes = 0] = digests.at.split(':').map(Number)
  const today = new Date(now)
  // No month is longer than this, so everything that is switched on is among these days.
  for (let ahead = 0; ahead <= 31; ahead++) {
    const day = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + ahead,
      hours,
      minutes,
    )
    const due = isDue(digests, day, written)
    const isMeant = filter === 'every' ? Object.values(due).includes(true) : due[filter]
    if (isMeant && day.getTime() > now) return day
  }
  return undefined
}

/** One line about the schedule, for the page with the summaries. */
export function scheduleLine(
  digests: Settings['digests'],
  filter: SummaryFilter,
  now = Date.now(),
  written: string[] = [],
): string {
  const next = nextSummary(digests, filter, now, written)
  if (!next)
    return t(
      {
        every: 'None come by themselves.',
        day: 'Daily ones are off.',
        week: 'Weekly ones are off.',
        month: 'Monthly ones are off.',
        topic: 'No topic has its own summary yet.',
      }[filter],
    )
  const days = Math.round(
    (next.setHours(12, 0, 0, 0) - new Date(now).setHours(12, 0, 0, 0)) / 86_400_000,
  )
  const at = clockAt(digests.at)
  if (days === 0) return t('The next one comes today at {at}.', { at })
  if (days === 1) return t('The next one comes tomorrow at {at}.', { at })
  return t('The next one comes on {day} at {at}.', { day: fullDate(next.getTime()), at })
}

export type Length = 'day' | 'week' | 'month'
export const lengths = (): [Length, string][] => [
  ['day', t('Last day')],
  ['week', t('Last week')],
  ['month', t('Last month')],
]

/** Asks for a summary right now. */
export function useNewSummary() {
  const run = useRun()
  const draft = useKept('summary', () => ({ period: 'day' as Length, topic: '' }))
  const form = draft.value
  const [busy, setBusy] = useState(false)
  return {
    ...form,
    change: draft.change,
    busy,
    async write(): Promise<string | undefined> {
      setBusy(true)
      const summary = await run('summaries.create', {
        period: form.period,
        topic: form.topic.trim() || undefined,
      })
      setBusy(false)
      if (summary) {
        play('news')
        draft.change({ topic: '' })
      }
      return summary ? summary.id : undefined
    },
  }
}
