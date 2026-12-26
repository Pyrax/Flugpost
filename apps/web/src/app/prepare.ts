import { prepareArticles, prepareData } from '@flugpost/app/data'
import { prepareHome } from '@flugpost/app/home'
import { inputOf } from '@flugpost/app/lists'
import type { Client } from '@flugpost/core'
import { treeOpen } from './beside.ts'
import { ChatPage, PluginPage, Reader, TreePane } from './late.tsx'
import { Feeds, FeedsPage, SettingsView, Summaries } from './parts.tsx'
import { hasColumns, isSingle } from './platform.ts'
import { isList, type Route } from './router.ts'

type Needed = Promise<unknown> | undefined

/** The feeds beside a list, unless someone hides them. */
const prepareTree = () => (hasColumns() && treeOpen.get() ? TreePane.prepare() : undefined)

/** What a page begins with. */
function needsOf(client: Client, { view, id, article }: Route, isReturn: boolean): Needed[] {
  if (article)
    return [
      Reader.prepare(),
      isList(view) ? prepareTree() : undefined,
      prepareData(client, 'articles.get', { id: article }),
    ]
  switch (view) {
    case 'home':
      return [prepareHome(client, isReturn)]
    case 'summaries':
      return [
        Summaries.prepare(),
        prepareData(client, 'summaries.list'),
        id ? prepareData(client, 'summaries.get', { id }) : undefined,
      ]
    case 'feeds':
      return [
        ...(isSingle() ? [Feeds.prepare()] : [FeedsPage.prepare(), prepareTree()]),
        id === 'discover' ? prepareData(client, 'discover.sources') : undefined,
        id === 'statistics' ? prepareData(client, 'stats.reading') : undefined,
      ]
    case 'settings':
      return [
        SettingsView.prepare(),
        prepareData(client, 'accounts.me'),
        id === 'ai' ? prepareData(client, 'ai.state') : undefined,
        // These stand above the rest, which would move down when they come later.
        id === 'ai' ? prepareData(client, 'ai.device') : undefined,
        !id || id === 'appearance' ? prepareData(client, 'sync.state') : undefined,
      ]
    case 'chat':
      return [ChatPage.prepare()]
    case 'plugin':
      return [PluginPage.prepare()]
    default:
      // Without words there is nothing to look for yet.
      return view === 'search' && !id
        ? [prepareTree()]
        : [
            prepareTree(),
            prepareArticles(client, inputOf({ view, id }), isReturn),
            prepareData(client, 'notices.list'),
          ]
  }
}

const together = (needed: Needed[]): Needed => {
  const waiting = needed.filter((one) => one !== undefined)
  return waiting.length > 0 ? Promise.allSettled(waiting) : undefined
}

/** Loads what a page begins with, so that it appears as a whole. Holds nothing when all of it is here. */
export const prepare = (client: Client, route: Route, isReturn: boolean): Needed =>
  together(needsOf(client, route, isReturn))

/** The same for the first page, together with the frame around it. */
export const prepareStart = (client: Client, route: Route): Needed =>
  together([
    ...needsOf(client, route, true),
    prepareData(client, 'settings.get'),
    prepareData(client, 'home.get'),
    prepareData(client, 'notices.list', { status: 'new' }),
  ])
