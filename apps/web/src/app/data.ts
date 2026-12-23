import type {
  ArticleRow,
  Client,
  CommandName,
  EngineEvent,
  Input,
  Output,
  Topic,
} from '@flugpost/core'
import {
  type InfiniteData,
  keepPreviousData,
  QueryClient,
  type UseQueryResult,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query'
import { createContext, useContext, useEffect } from 'react'
import { t } from './language.ts'
import { play } from './sound.ts'
import { toast } from './toast.ts'

export const ClientContext = createContext<Client | undefined>(undefined)

export function useClient(): Client {
  const client = useContext(ClientContext)
  if (!client) throw new Error('No client')
  return client
}

export const queries = new QueryClient({
  defaultOptions: {
    queries: { staleTime: Number.POSITIVE_INFINITY, retry: false, refetchOnWindowFocus: false },
  },
})

/** What a command reads. When one of these topics changes, its answer is loaded again. */
const readsFrom: Partial<Record<CommandName, Topic[]>> = {
  'articles.get': ['articles', 'settings'],
  'home.get': ['articles', 'feeds', 'rules'],
  'feeds.list': ['feeds', 'articles'],
  'settings.get': ['settings'],
  'rules.list': ['rules'],
  'notices.list': ['notices'],
  'summaries.list': ['summaries'],
  'summaries.get': ['summaries'],
  'summaries.visit': ['ai', 'summaries'],
  'chat.list': ['chats'],
  'chat.get': ['chats'],
  'ai.state': ['ai'],
  'accounts.list': ['accounts'],
  'groups.list': ['accounts', 'feeds'],
  'sync.state': ['settings'],
  'markdown.state': ['settings'],
  'plugins.list': ['settings'],
  'discover.browse': ['feeds'],
  'stats.reading': ['feeds'],
}

export function useData<Name extends CommandName>(
  name: Name,
  input: Input<Name> = {} as Input<Name>,
  { enabled = true, keep = false }: { enabled?: boolean; keep?: boolean } = {},
): UseQueryResult<Output<Name>, Error> {
  const client = useClient()
  return useQuery<Output<Name>, Error>({
    queryKey: [name, input],
    queryFn: () => client.call(name, input),
    enabled,
    ...(keep ? { placeholderData: keepPreviousData } : {}),
  } as Parameters<typeof useQuery<Output<Name>, Error>>[0])
}

export type ListInput = Input<'articles.list'>
type ListPage = Output<'articles.list'>

export function useArticles(input: ListInput, enabled = true) {
  const client = useClient()
  return useInfiniteQuery({
    queryKey: ['articles.list', input],
    queryFn: ({ pageParam }) => client.call('articles.list', { ...input, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: ListPage) => page.cursor,
    // A list stays as it is while someone reads it. Coming back to it loads it again.
    staleTime: 0,
    gcTime: 60_000,
    refetchOnMount: true,
    refetchOnReconnect: false,
    enabled,
  })
}

/** Runs a command that changes something. Problems are told to the person; the promise then holds false. */
export function useRun() {
  const client = useClient()
  return async <Name extends CommandName>(
    name: Name,
    input: Input<Name>,
  ): Promise<Output<Name> | false> => {
    try {
      return await client.call(name, input)
    } catch (error) {
      play('error')
      toast(messageOf(error), { tone: 'error' })
      return false
    }
  }
}

export const messageOf = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : t('Something went wrong. Try it again.')

/** Changes rows in every loaded list at once, before the engine has answered. */
export function patchArticles(ids: string[], patch: Partial<ArticleRow>): void {
  const changed = new Set(ids)
  const apply = <Row extends { id: string }>(row: Row): Row =>
    changed.has(row.id) ? { ...row, ...patch } : row
  queries.setQueriesData<InfiniteData<ListPage>>(
    { queryKey: ['articles.list'] },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({ ...page, articles: page.articles.map(apply) })),
      },
  )
  for (const id of ids) {
    queries.setQueryData<Output<'articles.get'>>(
      ['articles.get', { id }],
      (article) => article && { ...article, ...patch },
    )
  }
}

export function useMarks() {
  const run = useRun()
  return {
    async read(ids: string[], read = true) {
      patchArticles(ids, { read })
      await run('articles.mark', { ids, read })
    },
    async bookmark(id: string, bookmarked: boolean) {
      patchArticles([id], { bookmarked })
      play(bookmarked ? 'save' : 'done')
      await run('articles.mark', { ids: [id], bookmarked })
      if (!bookmarked)
        toast(t('Bookmark removed'), {
          undo: () => {
            patchArticles([id], { bookmarked: true })
            void run('articles.mark', { ids: [id], bookmarked: true })
          },
        })
    },
  }
}

/** Loads again what an event from the engine touches. Several events in a row are handled together. */
export function useLiveUpdates(client: Client): void {
  useEffect(() => {
    let topics = new Set<Topic>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const flush = () => {
      timer = undefined
      const now = topics
      topics = new Set()
      void queries.invalidateQueries({
        predicate: ({ queryKey: [name] }) =>
          readsFrom[name as CommandName]?.some((topic) => now.has(topic)) ?? false,
      })
      // New settings and rules change what belongs into a list. New articles only announce themselves.
      if (now.has('settings') || now.has('rules'))
        void queries.invalidateQueries({ queryKey: ['articles.list'] })
      else if (now.has('articles')) void queries.invalidateQueries({ queryKey: ['head'] })
    }
    return client.subscribe((event: EngineEvent) => {
      if (event.type !== 'changed') return
      for (const topic of event.topics) topics.add(topic)
      timer ??= setTimeout(flush, 150)
    })
  }, [client])
}
