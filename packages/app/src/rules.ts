import type { Article, Input, Rule } from '@flugpost/core'
import { topicsOf } from '@flugpost/core/stories'
import { useEffect, useState } from 'react'
import { useClient, useData, useRun } from './data.ts'
import { useAttempt, useKept } from './drafts.ts'
import { plural, t } from './language.ts'
import { numbers } from './settings.ts'
import { settle, toast } from './toast.ts'

export type RuleKind = Rule['kind']

export const ruleKinds: Record<
  RuleKind,
  {
    title: string
    about: string
    add: string
    example: string
    /** The question before one is deleted, and what happens to its articles then. */
    remove: string
    removed: string
  }
> = {
  alert: {
    title: 'Alerts',
    about:
      'Choose words or feeds, and Flugpost tells you at once when a new article fits, up to a limit for each day.',
    add: 'New alert',
    example: 'your town, trains',
    remove: 'Delete the alert {name}?',
    removed: 'What it found stays under Alerts.',
  },
  mute: {
    title: 'Muted',
    about: 'Articles with the words you choose are hidden, also those that are already here.',
    add: 'Mute something',
    example: 'horoscope, football',
    remove: 'Delete the filter {name}?',
    removed: 'The articles it hid come back.',
  },
  save: {
    title: 'Bookmarked automatically',
    about: 'New articles with the words you choose become bookmarks.',
    add: 'Bookmark something',
    example: 'recipe, solar power',
    remove: 'Delete the filter {name}?',
    removed: 'The bookmarks it made stay.',
  },
}

/** The folders and feeds that a rule can be limited to. */
function usePlaces() {
  const { folders = [], feeds = [], aside = [] } = useData('feeds.list').data ?? {}
  const places = [
    ...folders.map(({ id, name }) => ({ id, name, isFolder: true })),
    ...feeds.map(({ id, title }) => ({ id, name: title, isFolder: false })),
  ]
  // A rule for a feed that is set aside counts again as soon as the feed is back.
  const names = new Map(places.map(({ id, name }) => [id, name]))
  for (const { id, title } of aside) names.set(id, title)
  return { places, names }
}

type Place = ReturnType<typeof usePlaces>['places'][number]
const namesOf = (places: Place[], ids: string[]) =>
  places.filter(({ id }) => ids.includes(id)).map(({ name }) => name)

/** What a rule is called as long as nobody gives it a name: its words or, without any, the feeds it is about. */
export const usualNameOf = (words: string[], places: Place[], where: string[]) =>
  (words.length > 0 ? words : namesOf(places, where)).slice(0, 3).join(', ').slice(0, 80).trim()

/** The rules of one kind, each with a line that says what it does. */
export function useRules(kind: RuleKind) {
  const { data: rules } = useData('rules.list')
  const { names } = usePlaces()
  const placesOf = ({ feeds, folders }: Rule['spec']) => {
    const ids = [...feeds, ...folders]
    const known = ids.flatMap((id) => names.get(id) ?? [])
    // It finds nothing any more, and must not look like a rule for every feed.
    return ids.length > 0 && known.length === 0 && names.size > 0
      ? t('Only in feeds that are gone')
      : known.join(', ')
  }
  const describe = ({ name, spec, enabled }: Rule) => {
    const where = placesOf(spec)
    // Most rules are named after their words. Saying them twice helps nobody.
    const words = spec.terms.join(spec.match === 'all' ? ` ${t('and')} ` : ', ')
    const parts = [
      !enabled && t('Paused'),
      words !== name && words,
      where !== name && where,
      spec.question !== name && spec.question,
      kind === 'alert' && t('At most {n} a day', { n: spec.maxPerDay }),
    ]
    const text = parts.filter(Boolean).join('. ')
    return text.replace(/([?!.])\. /g, '$1 ') || t(where ? 'Every article' : 'In every feed')
  }
  return rules
    ?.filter((rule) => rule.kind === kind)
    .map((rule) => ({ rule, about: describe(rule) }))
}

/** A comma inside a pattern such as /a{1,2}/i belongs to it. */
export const splitTerms = (text: string) =>
  (text.match(/\s*\/(?:\\.|[^/\\\n])+\/i?(?=\s*(?:[,\n]|$))|[^,\n]+/g) ?? [])
    .map((term) => term.trim())
    .filter(Boolean)

/** Everything one can say about a rule while writing it. An article suggests words. */
export function useRuleForm(kind: RuleKind, rule: Rule | undefined, about?: Article) {
  const client = useClient()
  const { remove } = useRuleActions()
  const { places, names } = usePlaces()
  const { data: ai } = useData('ai.state')
  const draft = rule ? undefined : `rule ${kind} ${about?.id ?? ''}`
  const {
    value: form,
    change: keep,
    forget,
  } = useKept(draft, () => {
    const { terms = [], folders = [], feeds = [] } = rule?.spec ?? {}
    const where = [...folders, ...feeds]
    return {
      // A name that only repeats the words goes on following them.
      name: rule && rule.name !== usualNameOf(terms, places, where) ? rule.name : '',
      terms: terms.join(', '),
      match: rule?.spec.match ?? ('any' as const),
      where,
      perDay: rule?.spec.maxPerDay ?? 3,
      question: rule?.spec.question ?? '',
    }
  })
  const { busy, problem, attempt, tryAgain } = useAttempt()
  const words = splitTerms(form.terms)
  const folderIds = new Set(places.flatMap(({ id, isFolder }) => (isFolder ? [id] : [])))
  const usualName = usualNameOf(words, places, form.where)
  const change = (patch: Partial<typeof form>) => {
    tryAgain()
    keep(patch)
  }
  const has = (word: string) => words.some((term) => term.toLowerCase() === word.toLowerCase())
  const spec = {
    terms: words,
    match: form.match,
    fields: rule?.spec.fields,
    feeds: form.where.filter((id) => !folderIds.has(id)),
    folders: form.where.filter((id) => folderIds.has(id)),
  }
  const found = useTry(kind, spec)
  return {
    ...form,
    change,
    words,
    topics: about
      ? topicsOf(about.title, about.tags).map((word) => ({
          word,
          on: has(word),
          toggle: () =>
            change({
              terms: (has(word)
                ? words.filter((term) => term.toLowerCase() !== word.toLowerCase())
                : [...words, word]
              ).join(', '),
            }),
        }))
      : [],
    usualName,
    /** What the rule would have found in the last week. */
    found,
    /** Why the rule could not be saved, such as when its words are missing. */
    problem,
    busy,
    canAsk: kind === 'alert' && Boolean(ai?.ready.decisions || ai?.ready.texts),
    places: [
      // First, so that nobody overlooks what is gone, and it can be taken out.
      ...form.where
        .filter((id) => !places.some((place) => place.id === id))
        .map((id) => ({
          id,
          name: names.get(id) ?? t('No longer in your list'),
          isFolder: false,
        })),
      ...places,
    ],
    save: () =>
      attempt(async () => {
        if (words.length === 0 && form.where.length === 0)
          throw new Error(t('Enter at least one word, or choose feeds below.'))
        const question = form.question.trim()
        const result = await client.call('rules.save', {
          id: rule?.id,
          kind,
          name: form.name.trim() || usualName || t(ruleKinds[kind].title),
          enabled: rule?.enabled ?? true,
          spec: {
            ...spec,
            maxPerDay: form.perDay,
            question: kind === 'alert' ? question : undefined,
          },
        })
        forget()
        if (result.hidden + result.back === 0) toast(t('Saved'))
        else tellMuted(result.id, result, rule ? undefined : () => void remove(result))
      }),
  }
}

export const perDayChoices = (now: number) =>
  numbers(
    [1, 2, 3, 5, 10, 25, 100].map((n) => [n, String(n)]),
    now,
    String,
  )

/**
 * Says how many articles a change of a mute rule has hidden or brought back. What was said about the same rule before is
 * over with that, and so is its "Undo".
 */
function tellMuted(
  id: string,
  { hidden, back }: { hidden: number; back: number },
  undo?: () => void,
): void {
  const of = `rule ${id}`
  settle(of)
  if (hidden > 0)
    toast(plural(hidden, '{n} article is hidden now', '{n} articles are hidden now'), { undo, of })
  else if (back > 0) toast(plural(back, '{n} article is back', '{n} articles are back'), { of })
}

const looking = () => t('Looking through your articles')

export function useRuleActions() {
  const run = useRun()
  return {
    async pause(rule: Rule) {
      const result = await run('rules.save', { ...rule, enabled: !rule.enabled }, looking())
      if (result) tellMuted(rule.id, result)
    },
    async remove({ id }: Pick<Rule, 'id'>) {
      const result = await run('rules.remove', { id }, looking())
      if (result) tellMuted(id, result)
    },
  }
}

type Spec = Input<'rules.try'>['spec']

/** One sentence for no, one and several articles. What is muted is hidden, except for bookmarks and notes. */
const matching: [none: string, one: string, many: string] = [
  'No match in the last 7 days. Only whole words count.',
  'Matches 1 article of the last 7 days: {title}',
  'Matches {n} articles of the last 7 days, such as: {title}',
]
const hiding: typeof matching = [
  'Nothing to hide in the last 7 days. Only whole words count.',
  'Hides 1 article of the last 7 days: {title}',
  'Hides {n} articles of the last 7 days, such as: {title}',
]

function useTry(kind: RuleKind, spec: Spec): string {
  const client = useClient()
  const [text, setText] = useState('')
  const key = JSON.stringify(spec)
  useEffect(() => {
    const spec = JSON.parse(key) as Spec
    if (!spec.terms?.length && !spec.feeds?.length && !spec.folders?.length) return setText('')
    let old = false
    const timer = setTimeout(async () => {
      const found = await client.call('rules.try', { spec, kind }).catch(() => undefined)
      if (old) return
      const [first] = found?.titles ?? []
      const [none, one, many] = kind === 'mute' ? hiding : matching
      setText(
        !found ? '' : !first ? t(none) : plural(found.count, one, many).replace('{title}', first),
      )
    }, 400)
    return () => {
      old = true
      clearTimeout(timer)
    }
  }, [client, key, kind])
  return text
}
