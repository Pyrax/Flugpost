import { type Feed, type FeedCandidate, languages, type Output, topics } from '@flugpost/core'
import { escapeHtml } from '@flugpost/core/content/text'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useRef, useState } from 'react'
import { messageOf, queryOf, useClient, useData, useRun } from './data.ts'
import { play } from './feedback.ts'
import { number, plural, shortTime, t } from './language.ts'
import { useVisit } from './lists.ts'
import { isMailAddress } from './mail.ts'
import { store } from './store.ts'
import { settle, toast, toasts } from './toast.ts'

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

export const lastArticle = ({ lastArticleAt }: Feed) =>
  lastArticleAt
    ? t('Last article {time}', { time: shortTime(lastArticleAt) })
    : t('No articles yet')

/** The feeds folder by folder. Words leave only what they find, and the name of a folder finds everything in it. */
export function sortByFolder({ folders, feeds }: Output<'feeds.list'>, words = '') {
  const isMatch = (text: string) => text.toLowerCase().includes(words)
  const matching = (feeds: Feed[] = []) =>
    words ? feeds.filter(({ title, url }) => isMatch(`${title} ${url}`)) : feeds
  // Asked once and not again for each folder, because there can be thousands.
  const byFolder = Map.groupBy(feeds, ({ folderId }) => folderId)
  return {
    matching,
    folders: folders
      .map((folder) => {
        const inside = byFolder.get(folder.id) ?? []
        const isFound = isMatch(folder.name)
        return { folder, inside, isFound, feeds: isFound ? inside : matching(inside) }
      })
      .filter(({ feeds, isFound }) => isFound || feeds.length > 0),
    /** Those in no folder. */
    rest: matching(byFolder.get(null)),
  }
}

/** Adds a feed and offers to open it, where that is possible. */
export function useFollow(open?: (id: string) => void) {
  const client = useClient()
  const [busy, setBusy] = useState<string>()
  return {
    /** The address of the feed that is being added right now. */
    busy,
    async follow(feed: Pick<FeedCandidate, 'url' | 'title' | 'isClosed'>) {
      setBusy(feed.url)
      const { url, title: name } = feed
      let problem = t('{name} could not be added right now. Try again later.', { name })
      // The title of one that cannot be read here is only a guess, and its own comes later.
      const title = feed.isClosed ? undefined : name
      const result = await client.call('feeds.add', { url, title }).catch((error) => {
        // Nobody typed an address here, so the engine's advice about it would not help. Only a demo knows better.
        if (error.status === 501) problem = messageOf(error)
      })
      setBusy(undefined)
      if (!result) {
        play('error')
        toast(problem, { tone: 'error' })
        return undefined
      }
      play('save')
      toast(result.isNew ? t('{name} added', { name }) : t('You already have this feed'), {
        action: open && { label: t('Open'), run: () => open(result.id) },
      })
      return result.id
    },
  }
}

/** `isAbout` means that nothing has the name that was asked for, but this one writes about it. */
type Candidate = FeedCandidate & { isAbout?: boolean }

/** Looks for feeds. When there is only one it is added at once, otherwise the person chooses. */
function useFinder(
  open: ((id: string) => void) | undefined,
  look: (text: string) => Promise<Candidate[]>,
  start = '',
) {
  const { follow, busy } = useFollow(open)
  const [text, setWords] = useState(start)
  const [finding, setFinding] = useState(false)
  const [found, setFound] = useState<Candidate[]>()
  const [problem, setProblem] = useState('')
  // One that was started earlier and ends later leaves alone what was typed or found since.
  const latest = useRef({ words: '' })
  const add = async (feed: FeedCandidate, search = latest.current) => {
    if (!(await follow(feed))) return false
    setWords((now) => (now === search.words ? '' : now))
    if (search === latest.current) setFound(undefined)
    return true
  }
  return {
    text,
    setText(next: string) {
      // What is found for other words from now on is not shown any more.
      latest.current = { words: '' }
      setWords(next)
      setFinding(false)
      setProblem('')
      setFound(undefined)
    },
    busy: finding || (Boolean(busy) && !found),
    adding: busy,
    found,
    problem,
    add,
    /** Returns true when a feed was added. */
    async find(words = text): Promise<boolean> {
      // Whoever presses Enter twice means the same search.
      if (!words.trim() || (finding && words === latest.current.words)) return false
      const search = { words }
      latest.current = search
      setProblem('')
      setFound(undefined)
      setFinding(true)
      try {
        const feeds = await look(words.trim())
        const [first] = feeds
        if (first && feeds.length === 1 && !first.isPage && !first.isAbout)
          return await add(first, search)
        if (search === latest.current) setFound(feeds)
      } catch (error) {
        if (search === latest.current) setProblem(messageOf(error))
      } finally {
        if (search === latest.current) setFinding(false)
      }
      return false
    },
  }
}

/** An address, also of a computer at home such as nas:8080, or a short form such as @name@server. */
export const isAddress = (text: string) =>
  !isMailAddress(text) &&
  /^(https?:\/\/)?[^\s/.]+\.[^\s]{2,}$|^https?:\/\/\S+$|^[\w-]+:\d{2,5}(\/\S*)?$|^\/?[ru]\/\w+\/?$/i.test(
    text.trim(),
  )

/** Adds a feed by the address of a website, or by a name such as @name@server. */
export function useAddFeed(open?: (id: string) => void) {
  const client = useClient()
  return useFinder(open, async (url) => {
    try {
      return (await client.call('feeds.find', { url })).feeds
    } catch (error) {
      if (isAddress(url)) throw error
      const near = await client.call('discover.browse', { query: url }).catch(() => [])
      if (near.length === 0) throw error
      return near.slice(0, 8).map((feed) => ({ ...feed, description: feed.about, isAbout: true }))
    }
  })
}

/** What an import of everything brought along. */
function imported({ feeds, bookmarks, rules }: Output<'data.import'>): string {
  const list = [
    feeds > 0 && plural(feeds, '{n} feed', '{n} feeds'),
    bookmarks > 0 && plural(bookmarks, '{n} bookmark', '{n} bookmarks'),
    rules > 0 && plural(rules, '{n} alert or filter', '{n} alerts and filters'),
  ].filter(Boolean)
  // Settings and notes may still be other ones now.
  return list.length > 0
    ? t('Imported: {list}', { list: list.join(', ') })
    : t('Imported. No feed, bookmark, alert or filter was missing.')
}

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

export function useSource(
  source: Source,
  language: Language,
  open?: (id: string) => void,
  start?: string,
) {
  const client = useClient()
  return useFinder(
    open,
    async (text) =>
      (await client.call('discover.find', { source: source.id, text, language })).feeds,
    start,
  )
}

/** Why there is something to choose. */
export const foundTitle = (found: Candidate[]) =>
  found.some(({ isPage }) => isPage)
    ? t('This website has no feed. Flugpost can read the list of articles on the page instead:')
    : found.some(({ isAbout }) => isAbout)
      ? t('No outlet has this name, but this fits:')
      : t('Several feeds were found')
/** What helps to tell one feed from the others that were found. */
export function foundAbout({ description, latest, isPage, url }: Candidate, all: Candidate[]) {
  if (isPage) return latest?.map(({ title }) => title).join(' · ') || url
  const isShared = all.filter((other) => other.description === description).length > 1
  return (!isShared && description) || url
}
/** What someone should know before following a feed that sends a lot. Most send few articles, and say nothing here. */
export const amountOf = ({ perDay }: Pick<FeedCandidate, 'perDay'>) =>
  perDay ? t('About {n} articles a day', { n: number(perDay) }) : ''

/** What someone new has chosen so far. It stays while they look at another page. */
const firstFeeds = store<{
  language?: Language
  chosen: FeedTopic[]
  left: ReadonlySet<string>
  wasAdded: boolean
}>({ chosen: [], left: new Set(), wasAdded: false })

/** The first feeds of someone new: a few topics, and from each the best known feeds. */
export function useFirstFeeds(start: Language) {
  const client = useClient()
  const run = useRun()
  const remove = useUnsubscribe()
  const { language = start, chosen, left, wasAdded } = firstFeeds.use()
  const change = (next: Partial<ReturnType<typeof firstFeeds.get>>) =>
    firstFeeds.set((now) => ({ ...now, ...next }))
  const [busy, setBusy] = useState(false)
  const { data: all } = useData('discover.browse', { language })
  const { data: mine } = useData('feeds.list')
  const groups = useMemo(
    () =>
      chosen
        .map((topic) => ({
          topic,
          feeds: (all ?? []).filter((feed) => feed.topic === topic).slice(0, 5),
        }))
        // Not every topic has feeds in every language.
        .filter(({ feeds }) => feeds.length > 0),
    [all, chosen],
  )
  const shown = groups.flatMap(({ feeds }) => feeds.map(({ url }) => url))
  const followed = (url: string) => mine?.feeds.find((feed) => feed.url === url)
  const isOn = (url: string) => Boolean(followed(url)) || !left.has(url)
  return {
    language,
    setLanguage: (next: Language) => change({ language: next, left: new Set() }),
    topics: topics.filter((topic) => all?.some((feed) => feed.topic === topic)),
    chosen,
    toggleTopic(topic: FeedTopic) {
      const group = groups.find((group) => group.topic === topic)
      // Whoever comes back and takes a topic out means the feeds that it has brought.
      if (group && wasAdded) void remove(...group.feeds.flatMap(({ url }) => followed(url) ?? []))
      change({ chosen: group ? chosen.filter((entry) => entry !== topic) : [...chosen, topic] })
    },
    groups,
    isOn,
    toggleFeed(url: string) {
      const feed = followed(url)
      if (feed) void remove(feed)
      const next = new Set(left)
      if (feed || !next.delete(url)) next.add(url)
      change({ left: next })
    },
    /** How many would be new. */
    count: shown.filter((url) => isOn(url) && !followed(url)).length,
    hasFeeds: Boolean(mine?.feeds.length),
    /** The feeds that belong to no chosen topic, such as those that were added one by one. */
    others: mine?.feeds.filter(({ url }) => !shown.includes(url)) ?? [],
    remove,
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
      change({ wasAdded: Boolean(result) })
      return Boolean(result)
    },
    /** Takes away the folders of topics that were taken out again. */
    async tidy() {
      if (!wasAdded) return
      const { feeds, folders } = await client.call('feeds.list', {})
      const names = topics.map((topic) => t(topic))
      for (const { id, name } of folders)
        if (names.includes(name) && !feeds.some(({ folderId }) => folderId === id))
          await run('folders.remove', { id })
    },
  }
}

/** Adds a file from "Export everything" to what is here. */
export function useImport() {
  const run = useRun()
  const visit = useVisit()
  return async (data: unknown) => {
    const result = await run('data.import', { data }, t('Importing the file'))
    if (!result) return
    toast(imported(result))
    void visit()
  }
}

const feedsAdded = (count: number) => plural(count, '{n} feed added', '{n} feeds added')

/** Lists of feeds from and for other readers. */
export function useOpml(
  pick: () => Promise<string | undefined>,
  save: (name: string, text: string) => void,
) {
  const run = useRun()
  const visit = useVisit()
  const importAll = useImport()
  return {
    async load() {
      const opml = await pick()
      // An empty file has a message too.
      if (opml === undefined) return
      // What was wrong with the file before is over.
      toasts.set((list) => list.filter(({ tone }) => tone !== 'error'))
      const data = readExport(opml)
      if (data)
        return toast(t('This file has everything from Flugpost in it, not only feeds.'), {
          action: { label: t('Import everything'), run: () => void importAll(data) },
        })
      const result = await run('feeds.import', { opml }, t('Adding the feeds'))
      if (!result) return
      const { added, skipped } = result
      const known = plural(skipped, '{n} was already there', '{n} were already there')
      toast(
        skipped === 0
          ? feedsAdded(added)
          : added > 0
            ? `${feedsAdded(added)}, ${known}`
            : plural(
                skipped,
                'You already have the feed in this file',
                'You already have all {n} feeds in this file',
              ),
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
      if (text === undefined) return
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
      const names = unknown.slice(0, 5)
      if (unknown.length > 5) names.push(t('{n} more', { n: unknown.length - 5 }))
      const missing = t('without releases: {names}', { names: names.join(', ') })
      toast(names.length > 0 ? `${feedsAdded(added)}, ${missing}` : feedsAdded(added))
      if (added > 0) void visit()
    },
  }
}

type Left = { id: string; title: string; isAside: boolean }

/** Names the message about a feed that was left, which leaves itself when the feed is back. */
const leavingOf = ({ id }: Pick<Left, 'id'>) => `left ${id}`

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
      of: left.length === 1 ? leavingOf(first) : undefined,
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
    n === 1 ? t('Unsubscribed from {name}', { name }) : t('Unsubscribed from {n} feeds', { n }),
  )

export const useSetAside = () =>
  useLeaving('feeds.setAside', (n, name) =>
    n === 1 ? t('{name} set aside', { name }) : t('{n} feeds set aside', { n }),
  )

/** Checks a feed again that was set aside or did not work. */
export function useBringBack() {
  const run = useRun()
  const visit = useVisit()
  const { data } = useData('feeds.list')
  return async ({ id, title }: Left): Promise<boolean> => {
    if ((await run('feeds.restore', { id })) === false) return false
    settle(leavingOf({ id }))
    // Its folder may be closed, so nobody would see that it is there again.
    const before = data?.aside?.find((feed) => feed.id === id)
    const folder = data?.folders.find((folder) => folder.id === before?.folderId)?.name
    toast(
      folder
        ? t('{name} is back in {folder}', { name: title, folder })
        : t('{name} is back', { name: title }),
    )
    void visit(id)
    return true
  }
}

/** Looks where a feed that no longer works is now, and moves it there or brings it back. */
export function useNewAddress(feed: Left, onDone: (moved?: { id: string }) => void) {
  const { id, isAside } = feed
  const client = useClient()
  const run = useRun()
  const again = useBringBack()
  const [busy, setBusy] = useState<string>()
  const [problem, setProblem] = useState('')
  const { data, isError } = useQuery({
    ...queryOf(client, 'feeds.trace', { id }),
    gcTime: 0,
  })
  return {
    /** Empty while it is still looking. Without a server, nothing was found either. */
    found: isError ? { works: false, feeds: [] } : data,
    /** The address that is being tried right now. */
    busy,
    /** Why the last one cannot be used. It stands in the window, where a message would cover the field and its button. */
    problem,
    async bringBack() {
      if (await again(feed)) onDone()
    },
    async use(url: string) {
      setBusy(url)
      setProblem('')
      // Only a feed that is followed can move.
      if (isAside) await run('feeds.restore', { id })
      const moved = await client
        .call('feeds.replace', { id, url })
        .catch((error) => setProblem(messageOf(error)))
      if (!moved && isAside) await run('feeds.setAside', { id })
      setBusy(undefined)
      if (!moved) return
      // That it could not be loaded is over.
      settle('feeds.refresh')
      toast(t('The address is changed'))
      onDone(moved)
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
