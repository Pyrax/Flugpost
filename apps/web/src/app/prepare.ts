import { prepareArticles, prepareData } from '@flugpost/app/data'
import { prepareHome } from '@flugpost/app/home'
import { inputOf } from '@flugpost/app/lists'
import type { Client } from '@flugpost/core'
import { ChatPage, PluginPage, Reader } from './late.tsx'
import { Feeds, SettingsView, Summaries } from './parts.tsx'
import type { Route } from './router.ts'

type Needed = Promise<unknown> | undefined

/** What a page begins with. */
function needsOf(client: Client, { view, id, article }: Route, isReturn: boolean): Needed[] {
  if (article) return [Reader.prepare(), prepareData(client, 'articles.get', { id: article })]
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
        Feeds.prepare(),
        id === 'discover' ? prepareData(client, 'discover.sources') : undefined,
        id === 'statistics' ? prepareData(client, 'stats.reading') : undefined,
      ]
    case 'settings':
      return [
        SettingsView.prepare(),
        prepareData(client, 'accounts.me'),
        id === 'ai' ? prepareData(client, 'ai.state') : undefined,
        // It stands above the rest, which would move down when it comes later.
        id === 'ai' ? prepareData(client, 'ai.device') : undefined,
      ]
    case 'chat':
      return [ChatPage.prepare()]
    case 'plugin':
      return [PluginPage.prepare()]
    default:
      // Without words there is nothing to look for yet.
      return view === 'search' && !id
        ? []
        : [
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
