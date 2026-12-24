import { type FeedCandidate, type Folder, languages, type Output, topics } from '@flugpost/core'
import { escapeHtml } from '@flugpost/core/content/text'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { messageOf, useClient, useData, useRun } from './data.ts'
import { play } from './feedback.ts'
import { reloadSections } from './home.ts'
import { number, plural, t } from './language.ts'
import { useVisit } from './lists.ts'
import { store } from './store.ts'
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

/**
 * The folder whose dialog is open, or an empty object for a new one. `feed` goes into the new folder at once, and `made`
 * is the folder that was just made, until the list of all feeds has it.
 */
export const editedFolder = store<{ id?: string; feed?: string; made?: Folder } | undefined>(
  undefined,
)

/** Gives a folder a section of its own on the front page, or takes it away. */
export function useFolderOnHome() {
  const run = useRun()
  return async (id: string, home: boolean) => {
    if ((await run('folders.update', { id, options: { home } })) === false) return false
    void reloadSections()
    return true
  }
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

/** An address, also of a computer at home such as nas:8080, or a short form such as @name@server. */
export const isAddress = (text: string) =>
  /^(https?:\/\/)?[^\s/.]+\.[^\s]{2,}$|^https?:\/\/\S+$|^[\w-]+:\d{2,5}(\/\S*)?$|^\/?[ru]\/\w+\/?$/i.test(
    text.trim(),
  )

/** Adds a feed by the address of a website, or by a name such as @name@server. */
export function useAddFeed(open?: (id: string) => void) {
  const client = useClient()
  return useFinder(open, async (url) => (await client.call('feeds.find', { url })).feeds)
}

/** What an import of everything brought along. */
export const imported = ({ feeds, bookmarks }: Output<'data.import'>) =>
  feeds + bookmarks === 0
    ? t('Everything in this file was here already')
    : t('Imported: {list}', {
        list: [
          plural(feeds, '{n} feed', '{n} feeds'),
          plural(bookmarks, '{n} bookmark', '{n} bookmarks'),
        ].join(', '),
      })

export type Source = Output<'discover.sources'>[number]

/** Services such as YouTube or Bluesky, where a name is enough. */
export function useSources(query = ''): Source[] {
  const { data } = useData('discover.sources')
  const words = query.toLowerCase().split(/\s+/)
  return (data ?? []).filter(({ name, about, group }) => {
    const text = `${name} ${about} ${group}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

export function useSource(source: Source, language: Language, open?: (id: string) => void) {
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
/** What someone should know before following a feed that sends a lot. Most send few articles, and say nothing here. */
export const amountOf = ({ perDay }: Pick<FeedCandidate, 'perDay'>) =>
  perDay ? t('About {n} articles a day', { n: number(perDay) }) : ''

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
        feeds: (all ?? []).filter((feed) => feed.topic === topic).slice(0, 5),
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
            ({ title, url }) =>
              `<outline type="rss" text="${escapeHtml(title)}" xmlUrl="${escapeHtml(url)}"/>`,
          )
        return inside.length > 0
          ? `<outline text="${escapeHtml(t(topic))}">${inside.join('')}</outline>`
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

/** Lists of feeds from and for other readers. */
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
      const result = await run('feeds.import', { opml }, t('Adding the feeds'))
      if (!result) return
      toast(
        result.skipped > 0
          ? [
              plural(result.added, '{n} feed added', '{n} feeds added'),
              plural(result.skipped, '{n} was already there', '{n} were already there'),
            ].join(', ')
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

type Found = Output<'packages.find'>
type Package = Found['packages'][number]

/** Follows the new versions of everything a program is made of. */
export function usePackages(pick: () => Promise<string | undefined>) {
  const run = useRun()
  const visit = useVisit()
  const [found, setFound] = useState<Found>()
  const [chosen, setChosen] = useState<ReadonlySet<Package>>(new Set())
  const [busy, setBusy] = useState(false)
  /** Chooses all of these, or none of them when all are chosen already. */
  const toggleAll = (list: Package[]) => {
    const isAll = list.every((entry) => chosen.has(entry))
    const next = new Set(chosen)
    for (const entry of list) isAll ? next.delete(entry) : next.add(entry)
    setChosen(next)
  }
  return {
    /** What the file names, once one was chosen. */
    packages: found?.packages,
    /** What the file names too, but nobody announces new versions of. */
    others: found?.others ?? [],
    chosen,
    busy,
    async load() {
      const text = await pick()
      if (!text) return
      const result = await run('packages.find', { text }, t('Reading the file'))
      if (!result) return
      setFound(result)
      // A short list is what the person wrote, a long one has every small part in it.
      setChosen(new Set(result.packages.length > 40 ? [] : result.packages))
    },
    toggleAll,
    toggle: (entry: Package) => toggleAll([entry]),
    close: () => setFound(undefined),
    async follow() {
      setBusy(true)
      const waiting = [...chosen]
      const unknown: string[] = []
      let added = 0
      while (waiting.length > 0) {
        const result = await run('packages.follow', { packages: waiting.splice(0, 100) })
        if (!result) break
        added += result.added
        unknown.push(...result.unknown)
      }
      setBusy(false)
      // Nothing worked, and the reason was shown already.
      if (added === 0 && unknown.length === 0 && waiting.length > 0) return
      setFound(undefined)
      const more = unknown.length - 5
      toast(
        [
          plural(added, '{n} feed added', '{n} feeds added'),
          unknown.length > 0 &&
            t('without releases: {names}', {
              names: [...unknown.slice(0, 5), more > 0 && t('{n} more', { n: more })]
                .filter(Boolean)
                .join(', '),
            }),
        ]
          .filter(Boolean)
          .join(', '),
      )
      if (added > 0) void visit()
    },
  }
}

type Left = { id: string; title: string; isAside: boolean }

/** Leaves one or more feeds. Undo brings each of them back to where it was. */
function useLeaving(
  command: 'feeds.remove' | 'feeds.setAside',
  say: (count: number, name: string) => string,
) {
  const run = useRun()
  return async (...feeds: Left[]) => {
    const left: Left[] = []
    for (const feed of feeds) if ((await run(command, { id: feed.id })) !== false) left.push(feed)
    const [first] = left
    if (!first) return false
    toast(say(left.length, first.title), {
      undo: async () => {
        for (const { id, isAside } of left)
          await run(isAside ? 'feeds.setAside' : 'feeds.restore', { id })
      },
    })
    return true
  }
}

export const useUnsubscribe = () =>
  useLeaving('feeds.remove', (n, name) =>
    n === 1 ? t('{name} removed', { name }) : t('{n} feeds removed', { n }),
  )

export const useSetAside = () =>
  useLeaving('feeds.setAside', (n, name) =>
    n === 1 ? t('{name} set aside', { name }) : t('{n} feeds set aside', { n }),
  )

/** Looks where a feed that no longer works is now, and moves it there or brings it back. */
export function useNewAddress({ id, title, isAside }: Left, onDone: () => void) {
  const client = useClient()
  const run = useRun()
  const visit = useVisit()
  const [busy, setBusy] = useState<string>()
  const { data } = useQuery({
    queryKey: ['feeds.trace', { id }],
    queryFn: () => client.call('feeds.trace', { id }),
    gcTime: 0,
  })
  return {
    /** Empty while it is still looking. */
    found: data,
    /** The address that is being tried right now. */
    busy,
    async bringBack() {
      if ((await run('feeds.restore', { id })) === false) return
      onDone()
      toast(t('{name} is back', { name: title }))
      await visit(id)
    },
    async use(url: string) {
      setBusy(url)
      // Only a feed that is followed can move.
      if (isAside) await run('feeds.restore', { id })
      const moved = await run('feeds.replace', { id, url })
      if (moved === false && isAside) await run('feeds.setAside', { id })
      setBusy(undefined)
      if (moved === false) return
      toast(t('The address is changed'))
      onDone()
    },
  }
}

/** The content of an export, or null, so that nobody is asked whether to import a file that is something else. */
export function readExport(text: string): unknown {
  try {
    const data = JSON.parse(text)
    return data?.format === 'flugpost' ? data : null
  } catch {
    return null
  }
}
