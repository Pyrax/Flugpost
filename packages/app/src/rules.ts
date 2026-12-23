import type { Rule } from '@flugpost/core'
import { useState } from 'react'
import { useData, useRun } from './data.ts'
import { t } from './language.ts'

export type RuleKind = Rule['kind']

export const ruleKinds: Record<
  RuleKind,
  { title: string; about: string; add: string; example: string }
> = {
  alert: {
    title: 'Alerts',
    about: 'You are told at once when an article matches, up to a limit for each day.',
    add: 'New alert',
    example: 'CVE, Linux kernel',
  },
  mute: {
    title: 'Muted',
    about: 'Matching articles never show up.',
    add: 'Mute something',
    example: 'horoscope, transfer rumours',
  },
  save: {
    title: 'Bookmarked automatically',
    about: 'Matching articles become bookmarks, and Markdown files if you save those.',
    add: 'New rule',
    example: 'SQLite',
  },
}

/** The rules of one kind, each with a line that says what it does. */
export function useRules(kind: RuleKind) {
  const { data: rules } = useData('rules.list')
  const { data: feeds } = useData('feeds.list')
  const names = new Map([
    ...(feeds?.feeds.map(({ id, title }): [string, string] => [id, title]) ?? []),
    ...(feeds?.folders.map(({ id, name }): [string, string] => [id, name]) ?? []),
  ])
  const describe = ({ spec }: Rule) =>
    [
      spec.terms.join(spec.match === 'all' ? ` ${t('and')} ` : ', '),
      [...spec.feeds, ...spec.folders]
        .map((id) => names.get(id))
        .filter(Boolean)
        .join(', '),
      spec.question,
      kind === 'alert' && t('at most {n} a day', { n: spec.maxPerDay }),
    ]
      .filter(Boolean)
      .join('. ')
  return rules
    ?.filter((rule) => rule.kind === kind)
    .map((rule) => ({ rule, about: describe(rule) }))
}

const splitTerms = (text: string) =>
  (text.match(/\/[^/]+\/i?|[^,\n]+/g) ?? []).map((term) => term.trim()).filter(Boolean)

/** Everything one can say about a rule while writing it. */
export function useRuleForm(kind: RuleKind, rule: Rule | undefined) {
  const run = useRun()
  const { data: feeds } = useData('feeds.list')
  const { data: ai } = useData('ai.state')
  const [form, setForm] = useState({
    name: rule?.name ?? '',
    terms: rule?.spec.terms.join(', ') ?? '',
    match: rule?.spec.match ?? ('any' as const),
    where: [...(rule?.spec.folders ?? []), ...(rule?.spec.feeds ?? [])],
    perDay: rule?.spec.maxPerDay ?? 3,
    question: rule?.spec.question ?? '',
  })
  const [busy, setBusy] = useState(false)
  const words = splitTerms(form.terms)
  const folderIds = new Set(feeds?.folders.map(({ id }) => id))
  const usualName = words.slice(0, 3).join(', ')
  return {
    ...form,
    change: (patch: Partial<typeof form>) => setForm((now) => ({ ...now, ...patch })),
    words,
    usualName,
    busy,
    canAsk: kind === 'alert' && Boolean(ai?.ready.decisions || ai?.ready.texts),
    places: [
      ...(feeds?.folders.map(({ id, name }) => ({ id, name, isFolder: true })) ?? []),
      ...(feeds?.feeds.map(({ id, title }) => ({ id, name: title, isFolder: false })) ?? []),
    ],
    async save() {
      setBusy(true)
      const { name, match, where, perDay } = form
      const question = form.question.trim()
      const result = await run('rules.save', {
        id: rule?.id,
        kind,
        name: name.trim() || usualName || question.slice(0, 60) || t('Rule'),
        enabled: rule?.enabled ?? true,
        spec: {
          terms: words,
          match,
          fields: rule?.spec.fields,
          feeds: where.filter((id) => !folderIds.has(id)),
          folders: where.filter((id) => folderIds.has(id)),
          maxPerDay: perDay,
          question: kind === 'alert' && question ? question : undefined,
        },
      })
      setBusy(false)
      return Boolean(result)
    },
  }
}

export const perDayChoices = [1, 2, 3, 5, 10, 25, 100].map((n): [number, string] => [n, String(n)])
