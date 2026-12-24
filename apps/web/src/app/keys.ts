import { readAloud } from '@flugpost/app/article'
import { chatPanel, openChat } from '@flugpost/app/chat'
import { queries, queryOf, useClient } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { useRefresh } from '@flugpost/app/lists'
import { canListen, pause, speech } from '@flugpost/app/speech'
import { rememberUndo, toast, undoLast } from '@flugpost/app/toast'
import { useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { useArticleActions } from '../reading/actions.ts'
import { noteEditor, useTextSize } from '../reading/Reader.tsx'
import { sendTo } from '../reading/SendTo.tsx'
import { focused, openNeighbor } from '../reading/shown.ts'
import { feedsInOrder } from '../reading/Tree.tsx'
import { openFeeds } from '../reading/trouble.tsx'
import { closeChat } from '../views/Chat.tsx'
import { platform } from './platform.ts'
import { goBack, isList, navigate, pageBox, type Route, useRoute } from './router.ts'

/** Whether a field takes this key itself. A switch only takes those that change it. */
const needsKey = (field: HTMLElement, key: string) =>
  field.isContentEditable ||
  (field.matches('input:is([type="checkbox"], [type="radio"], [type="range"])')
    ? key === ' ' || key.startsWith('Arrow')
    : field.matches('input, textarea, select'))

/** What waits for an answer and gets the keys until then. */
const asking = 'dialog[open], [popover]:popover-open:not(.toasts)'

const nameOf = ({ key, ctrlKey, metaKey, altKey }: KeyboardEvent) =>
  `${ctrlKey || metaKey ? 'Ctrl+' : altKey ? 'Alt+' : ''}${key === ' ' ? 'Space' : key}`

const scrolling = new Set(['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp', ' '])

/** Each page scrolls inside of itself, and a browser scrolls only what has the focus. So it goes there first. */
function focusPage({ key, target }: KeyboardEvent): void {
  if (!scrolling.has(key) || !(target instanceof HTMLElement) || needsKey(target, key)) return
  const isOutside = target.matches('body, #main') || target.closest('.top, .row[aria-current]')
  if (!isOutside || (key === ' ' && target.closest('button, a'))) return
  const page = pageBox()
  if (!page || document.querySelector(asking)) return
  page.tabIndex = Math.max(page.tabIndex, -1)
  page.focus({ preventScroll: true })
}

/** Goes through the rows of a list without opening one. */
function focusRow(event: KeyboardEvent, step: 1 | -1): void {
  const rows = [...document.querySelectorAll<HTMLElement>('.list .row')]
  const at = rows.indexOf(document.activeElement as HTMLElement)
  if (at < 0 && document.querySelector('.reader')) return
  const isInSight = (row: HTMLElement) => row.getBoundingClientRect().bottom > 160
  const next = at < 0 ? rows.find(isInSight) : rows[at + step]
  if (!next) return
  event.preventDefault()
  next.focus({ preventScroll: true })
  next.scrollIntoView({ block: 'nearest' })
}

/**
 * Keys that work anywhere, except while typing. Two keys in a row are written as "g h". Those with Ctrl or Alt and
 * the ones like F5 belong to the window, also while typing.
 */
function useKeys(bindings: Record<string, (event: KeyboardEvent) => void>): void {
  const latest = useRef(bindings)
  latest.current = bindings
  useEffect(() => {
    let before = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      const key = nameOf(event)
      if (/^(Ctrl\+|Alt\+|F\d)/.test(key)) {
        const run = latest.current[key]
        if (run) event.preventDefault()
        return run?.(event)
      }
      if (needsKey(event.target as HTMLElement, event.key) || document.querySelector(asking)) return
      const both = before && latest.current[`${before} ${key}`]
      const run = both || latest.current[key]
      before = both ? '' : key
      clearTimeout(timer)
      timer = setTimeout(() => {
        before = ''
      }, 900)
      if (run) run(event)
    }
    addEventListener('keydown', focusPage, { capture: true })
    addEventListener('keydown', onKey)
    return () => {
      removeEventListener('keydown', focusPage, { capture: true })
      removeEventListener('keydown', onKey)
      clearTimeout(timer)
    }
  }, [])
}

/** What the window of the desktop app needs keys for, because no browser is around the page. */
function windowKeys(refresh: () => void, search: () => void): Record<string, () => void> {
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

const press = (button: string) => document.querySelector<HTMLButtonElement>(button)?.click()

/** What each key does. The list of them is in views/settings/More.tsx. */
export function useShortcuts(help: () => void) {
  const route = useRoute()
  const client = useClient()
  const actions = useArticleActions()
  const refresh = useRefresh(openFeeds)
  const textSize = useTextSize()
  /** The open article, or the one that has the focus in a list. */
  const here = () => route.article ?? focused()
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
    const field = () => document.querySelector<HTMLInputElement>('#search')
    // On the page of the search, the words stay and can be changed.
    if (!field()?.checkVisibility()) flushSync(() => navigate({ view: 'search' }))
    field()?.select()
  }
  useKeys({
    ...windowKeys(() => void refresh(), search),
    j: () => openNext(1),
    k: () => openNext(-1),
    ArrowDown: (event) => focusRow(event, 1),
    ArrowUp: (event) => focusRow(event, -1),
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
      const page = box.clientHeight * 0.85
      if (event.shiftKey) return box.scrollBy({ top: -page, behavior: 'smooth' })
      const isEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4
      const more = box.querySelector<HTMLButtonElement>('[data-whole]')
      if (isEnd && more) more.click()
      else if (isEnd) openNext(1)
      else box.scrollBy({ top: page, behavior: 'smooth' })
    },
    n: (event) => {
      event.preventDefault()
      if (route.article) noteEditor.set(route.article)
    },
    o: () => sendTo.set(here()),
    m: async () => {
      const now = await article()
      if (!now) return
      await actions.readStory(now, !now.read)
      rememberUndo(() => void actions.readStory(now, now.read))
    },
    s: async () => {
      const now = await article()
      if (now) await actions.bookmark(now.id, !now.bookmarked)
    },
    l: async () => {
      const reading = speech.get()
      if (reading && (!route.article || reading.place.article === route.article))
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
    c: () => press('[data-compare]'),
    e: () => press('[data-edits]'),
    '+': () => textSize.more?.(),
    '-': () => textSize.less?.(),
    A: () => press('[data-mark-all]'),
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
