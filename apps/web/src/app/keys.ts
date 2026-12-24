import { readAloud } from '@flugpost/app/article'
import { chatPanel, openChat } from '@flugpost/app/chat'
import { queries, queryOf, useClient } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { useRefresh } from '@flugpost/app/lists'
import { canListen, pause, speech } from '@flugpost/app/speech'
import { toast, undoLast } from '@flugpost/app/toast'
import { useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { useArticleActions } from '../reading/actions.ts'
import { noteEditor } from '../reading/Reader.tsx'
import { sendTo } from '../reading/SendTo.tsx'
import { openNeighbor } from '../reading/shown.ts'
import { feedsInOrder } from '../reading/Tree.tsx'
import { openFeeds } from '../reading/trouble.tsx'
import { closeChat } from '../views/Chat.tsx'
import { platform } from './platform.ts'
import { goBack, isList, navigate, type Route, useRoute } from './router.ts'

/**
 * Keys that work anywhere, except while typing. Two keys in a row are written as "g h". Those with Ctrl or Alt belong to
 * the window, also while typing.
 */
function useKeys(bindings: Record<string, (event: KeyboardEvent) => void>): void {
  const latest = useRef(bindings)
  latest.current = bindings
  useEffect(() => {
    let before = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      const held = event.ctrlKey || event.metaKey ? 'Ctrl+' : event.altKey ? 'Alt+' : ''
      if (held) {
        const run = latest.current[held + event.key]
        if (run) event.preventDefault()
        return run?.(event)
      }
      const target = event.target as HTMLElement
      if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (document.querySelector('dialog[open], [popover]:popover-open:not(.toasts)')) return
      const key = event.key === ' ' ? 'Space' : event.key
      const both = before && latest.current[`${before} ${key}`]
      const run = both || latest.current[key]
      before = both ? '' : key
      clearTimeout(timer)
      timer = setTimeout(() => {
        before = ''
      }, 900)
      if (run) run(event)
    }
    addEventListener('keydown', onKey)
    return () => {
      removeEventListener('keydown', onKey)
      clearTimeout(timer)
    }
  }, [])
}

/** What the window of the desktop app needs keys for, because no browser is around the page. */
function windowKeys(refresh: () => void, search: () => void) {
  const wish = platform().computer?.window
  if (!wish) return {}
  return {
    F5: refresh,
    'Ctrl+r': refresh,
    'Ctrl+f': search,
    'Ctrl+,': () => navigate({ view: 'settings' }),
    'Alt+ArrowLeft': () => history.back(),
    'Alt+ArrowRight': () => history.forward(),
    'Ctrl++': () => wish('larger'),
    'Ctrl+=': () => wish('larger'),
    'Ctrl+-': () => wish('smaller'),
    'Ctrl+0': () => wish('normal'),
    'Ctrl+w': () => wish('close'),
    'Ctrl+q': () => wish('quit'),
    F11: () => wish('full'),
  }
}

/** What each key does. The list of them is in views/settings/More.tsx. */
export function useShortcuts(help: () => void) {
  const route = useRoute()
  const client = useClient()
  const actions = useArticleActions()
  const refresh = useRefresh(openFeeds)
  /** The open article, or the one that has the focus in a list. */
  const here = () =>
    route.article ??
    document.activeElement?.closest<HTMLElement>(':is(.row, .story)[data-id]')?.dataset.id
  const article = async () => {
    const id = here()
    if (!id) return undefined
    return queries.fetchQuery(queryOf(client, 'articles.get', { id }))
  }
  /** Pages without a list have no next article. */
  const openNext = (step: 1 | -1) => {
    if (route.article || route.view === 'home' || isList(route.view)) openNeighbor(step)
  }
  const go = (view: Route['view']) => () => navigate({ view })
  /** The next feed with something to read, in the order of the feed list. */
  const openFeedAround = async (step: 1 | -1) => {
    const data = await queries.ensureQueryData(queryOf(client, 'feeds.list', {}))
    const all = feedsInOrder(data)
    const at = all.findIndex(({ id }) => route.view === 'feed' && id === route.id)
    const rest = step > 0 ? all.slice(at + 1) : all.slice(0, Math.max(at, 0)).reverse()
    const next = rest.find(({ unread }) => unread > 0)
    if (!next) return
    navigate({ view: 'feed', id: next.id })
    // After the list has changed, so that the feed is in sight.
    requestAnimationFrame(() =>
      document.querySelector('.tree [aria-current="page"]')?.scrollIntoView({ block: 'nearest' }),
    )
  }
  const search = () => {
    flushSync(() => navigate({ view: 'search' }))
    document.getElementById('search')?.focus()
  }
  useKeys({
    ...windowKeys(() => void refresh(), search),
    j: () => openNext(1),
    k: () => openNext(-1),
    ArrowRight: () => route.article && openNeighbor(1),
    ArrowLeft: () => route.article && openNeighbor(-1),
    Escape: () => {
      if (chatPanel.get().open) closeChat()
      else if (route.article) goBack({ view: route.view, id: route.id })
    },
    Space: (event) => {
      const box = document.querySelector('.reader')
      if (!box || (event.target as HTMLElement).closest('button, a, summary')) return
      event.preventDefault()
      const isEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4
      const more = box.querySelector<HTMLButtonElement>('[data-whole]')
      if (isEnd && more) more.click()
      else if (isEnd) openNext(1)
      else box.scrollBy({ top: box.clientHeight * 0.85, behavior: 'smooth' })
    },
    n: (event) => {
      event.preventDefault()
      if (route.article) noteEditor.set(route.article)
    },
    o: () => sendTo.set(here()),
    m: async () => {
      const now = await article()
      if (now) await actions.readStory(now, !now.read)
    },
    s: async () => {
      const now = await article()
      if (now) await actions.bookmark(now.id, !now.bookmarked)
    },
    l: async () => {
      const reading = speech.get()
      if (reading && (!route.article || reading.id === route.article))
        return pause(!reading.isPaused)
      const now = await article()
      if (now && canListen()) void readAloud(client, now)
    },
    v: async () => {
      const now = await article()
      if (now) actions.openOriginal(now)
    },
    a: (event) => {
      event.preventDefault()
      openChat({ articleId: here() })
    },
    A: () => document.querySelector<HTMLButtonElement>('[data-mark-all]')?.click(),
    r: () => void refresh(),
    z: () => {
      if (!undoLast()) toast(t('Nothing to undo'))
    },
    '/': (event) => {
      event.preventDefault()
      search()
    },
    '?': help,
    J: () => openFeedAround(1),
    K: () => openFeedAround(-1),
    'g h': go('home'),
    'g a': go('all'),
    'g u': go('unread'),
    'g b': go('bookmarks'),
    'g s': go('summaries'),
    'g f': go('feeds'),
  })
}
