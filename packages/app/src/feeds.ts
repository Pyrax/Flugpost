import {
  type CatalogFeed,
  type FeedCandidate,
  languages,
  type Output,
  topics,
} from '@flugpost/core'
import { useMemo, useState } from 'react'
import { messageOf, useClient, useData, useRun } from './data.ts'
import { play } from './feedback.ts'
import { plural, t } from './language.ts'
import { useVisit } from './lists.ts'
import { toast } from './toast.ts'

export type Language = (typeof languages)[number]
export type FeedTopic = (typeof topics)[number]

export const languageNames: Record<Language, string> = {
  en: 'English',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
}

/** The first language of someone that the catalog has feeds in. */
export const languageFrom = (codes: readonly string[]): Language => {
  const own = codes.map((code) => code.slice(0, 2))
  return languages.find((code) => own.includes(code)) ?? 'en'
}

/** Adds a feed and offers to open it, where that is possible. */
export function useFollow(open?: (id: string) => void) {
  const run = useRun()
  const [busy, setBusy] = useState<string>()
  return {
    /** The address of the feed that is being added right now. */
    busy,
    async follow(feed: { url: string; title: string }, folderId?: string) {
      setBusy(feed.url)
      const result = await run('feeds.add', { url: feed.url, title: feed.title, folderId })
      setBusy(undefined)
      if (!result) return undefined
      play('save')
      toast(
        result.isNew ? t('{name} added', { name: feed.title }) : t('You already read this feed'),
        { action: open && { label: t('Open'), run: () => open(result.id) } },
      )
      return result.id
    },
  }
}

/** Looks for feeds. When there is only one it is added at once, otherwise the person chooses. */
function useFinder(
  open: ((id: string) => void) | undefined,
  look: (text: string) => Promise<FeedCandidate[]>,
) {
  const { follow, busy } = useFollow(open)
  const [text, setWords] = useState('')
  const [finding, setFinding] = useState(false)
  const [found, setFound] = useState<FeedCandidate[]>()
  const [problem, setProblem] = useState('')
  const add = async (feed: FeedCandidate) => {
    if (!(await follow(feed))) return false
    setWords('')
    setFound(undefined)
    return true
  }
  return {
    text,
    setText(next: string) {
      setWords(next)
      setProblem('')
    },
    busy: finding || (Boolean(busy) && !found),
    adding: busy,
    found,
    problem,
    add,
    /** Returns true when a feed was added. */
    async find(words = text): Promise<boolean> {
      if (!words.trim()) return false
      setProblem('')
      setFound(undefined)
      setFinding(true)
      try {
        const feeds = await look(words.trim())
        const [first] = feeds
        if (!first) setProblem(t('No feed was found there.'))
        else if (feeds.length === 1 && !first.isPage) return await add(first)
        else setFound(feeds)
      } catch (error) {
        setProblem(messageOf(error))
      } finally {
        setFinding(false)
      }
      return false
    },
  }
}

/** Adds a feed by the address of a website, or by a name such as r/linux. */
export function useAddFeed(open?: (id: string) => void) {
  const client = useClient()
  return useFinder(open, async (url) => (await client.call('feeds.find', { url })).feeds)
}

export type Source = Output<'discover.sources'>[number]

/** Services such as YouTube or Reddit, where a name is enough. */
export function useSources(query = ''): Source[] {
  const { data } = useData('discover.sources')
  const words = query.toLowerCase().split(/\s+/)
  return (data ?? []).filter(({ name, about, group }) => {
    const text = `${name} ${about} ${group}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

export function useSource(source: Source, language: Language, open: (id: string) => void) {
  const client = useClient()
  return useFinder(
    open,
    async (text) =>
      (await client.call('discover.find', { source: source.id, text, language })).feeds,
  )
}

/** Why there is something to choose. */
export const foundTitle = (found: FeedCandidate[]) =>
  found.some(({ isPage }) => isPage)
    ? t('This website has no feed. Flugpost can read the list of articles on the page instead:')
    : t('Several feeds were found')
/** What helps to tell one feed from another. */
export const foundAbout = ({ description, latest, isPage, url }: FeedCandidate) =>
  (isPage ? latest?.map(({ title }) => title).join(' · ') : description) || url

const safe = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

/** The first feeds of someone new: a few topics, and from each the best known feeds. */
export function useFirstFeeds(start: Language) {
  const run = useRun()
  const [language, setLanguage] = useState(start)
  const [chosen, setChosen] = useState<FeedTopic[]>([])
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const { data: all } = useData('discover.browse', { language })
  const { data: mine } = useData('feeds.list')
  const groups = useMemo(
    () =>
      chosen.map((topic) => ({
        topic,
        feeds: ((all ?? []) as CatalogFeed[]).filter((feed) => feed.topic === topic).slice(0, 5),
      })),
    [all, chosen],
  )
  const isOn = (url: string) => !left.has(url)
  return {
    language,
    setLanguage(next: Language) {
      setLanguage(next)
      setLeft(new Set())
    },
    topics: topics.filter((topic) => all?.some((feed) => feed.topic === topic)),
    chosen,
    toggleTopic: (topic: FeedTopic) =>
      setChosen((now) =>
        now.includes(topic) ? now.filter((entry) => entry !== topic) : [...now, topic],
      ),
    groups,
    isOn,
    toggleFeed(url: string) {
      const next = new Set(left)
      if (!next.delete(url)) next.add(url)
      setLeft(next)
    },
    count: groups.flatMap(({ feeds }) => feeds).filter(({ url }) => isOn(url)).length,
    /** The names of feeds that were added one by one. */
    already: mine?.feeds.map(({ title }) => title) ?? [],
    busy,
    /** Puts every topic into a folder of its own. */
    async add() {
      setBusy(true)
      const outlines = groups.map(({ topic, feeds }) => {
        const inside = feeds
          .filter(({ url }) => isOn(url))
          .map(
            ({ title, url }) => `<outline type="rss" text="${safe(title)}" xmlUrl="${safe(url)}"/>`,
          )
        return inside.length > 0
          ? `<outline text="${safe(t(topic))}">${inside.join('')}</outline>`
          : ''
      })
      const result = await run('feeds.import', {
        opml: `<opml version="2.0"><body>${outlines.join('')}</body></opml>`,
      })
      setBusy(false)
      return Boolean(result)
    },
  }
}

/** Lists of feeds from and for other readers. Each app picks and saves files in its own way. */
export function useOpml(
  pick: () => Promise<string | undefined>,
  save: (name: string, text: string) => void,
) {
  const run = useRun()
  const visit = useVisit()
  return {
    async load() {
      const opml = await pick()
      if (!opml) return
      const result = await run('feeds.import', { opml })
      if (!result) return
      toast(
        result.skipped > 0
          ? t('{added} feeds added, {skipped} were already there', result)
          : plural(result.added, '{n} feed added', '{n} feeds added'),
      )
      void visit()
    },
    async save() {
      const result = await run('feeds.export', {})
      if (result) save('flugpost-feeds.opml', result.opml)
    },
  }
}

type Package = Output<'packages.find'>['packages'][number]

/** Follows the new versions of everything a program is made of. */
export function usePackages(pick: () => Promise<string | undefined>) {
  const run = useRun()
  const visit = useVisit()
  const [packages, setPackages] = useState<Package[]>()
  const [chosen, setChosen] = useState<ReadonlySet<Package>>(new Set())
  const [busy, setBusy] = useState(false)
  return {
    /** What the file names, once one was chosen. */
    packages,
    chosen,
    busy,
    async load() {
      const text = await pick()
      if (!text) return
      const found = await run('packages.find', { text })
      if (!found) return
      setPackages(found.packages)
      // A short list is what the person wrote, a long one has every small part in it.
      setChosen(new Set(found.packages.length > 40 ? [] : found.packages))
    },
    toggle(entry: Package) {
      const next = new Set(chosen)
      if (!next.delete(entry)) next.add(entry)
      setChosen(next)
    },
    close: () => setPackages(undefined),
    async follow() {
      setBusy(true)
      const result = await run('packages.follow', { packages: [...chosen] })
      setBusy(false)
      if (!result) return
      setPackages(undefined)
      toast(
        [
          plural(result.added, '{n} feed added', '{n} feeds added'),
          result.unknown.length > 0 &&
            t('without releases: {names}', { names: result.unknown.slice(0, 5).join(', ') }),
        ]
          .filter(Boolean)
          .join(', '),
      )
      void visit()
    },
  }
}

export function useUnsubscribe() {
  const run = useRun()
  return async (...feeds: { id: string; title: string }[]) => {
    const gone: typeof feeds = []
    for (const feed of feeds)
      if ((await run('feeds.remove', { id: feed.id })) !== false) gone.push(feed)
    const [first] = gone
    if (!first) return
    toast(
      gone.length === 1
        ? t('{name} removed', { name: first.title })
        : t('{n} feeds removed', { n: gone.length }),
      {
        undo: async () => {
          for (const { id } of gone) await run('feeds.restore', { id })
        },
      },
    )
  }
}
