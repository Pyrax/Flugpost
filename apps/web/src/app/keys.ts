import { chatPanel, closeChat } from '@flugpost/app/chat'
import { knownArticle, messageOf, queries, queryOf, useClient } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { canListen, pause, speech } from '@flugpost/app/speech'
import { rememberUndo, toast, undoLast } from '@flugpost/app/toast'
import { useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { held } from '../reading/ArticleMenu.tsx'
import { useArticleActions } from '../reading/actions.ts'
import { noteEditor, sendTo, useTextSize } from '../reading/open.tsx'
import { focused, openNeighbor } from '../reading/shown.ts'
import { feedsInOrder } from '../reading/Tree.tsx'
import { useCheck } from '../reading/trouble.tsx'
import { askAssistant } from './asking.ts'
import { platform, smooth } from './platform.ts'
import {
  goBack,
  isList,
  navigate,
  pageBox,
  parseRoute,
  type Route,
  readRoute,
  rowsInSight,
  useRoute,
} from './router.ts'

/** Whether a field takes this key itself. A switch only takes those that change it. */
const needsKey = (field: HTMLElement, key: string) =>
  field.isContentEditable ||
  (field.matches('audio, video, input:is([type="checkbox"], [type="radio"], [type="range"])')
    ? key === ' ' || key.startsWith('Arrow')
    : field.matches('input, textarea, select'))

/** The player of a sound or a video that was clicked last. */
let player: HTMLMediaElement | undefined

/**
 * Space and the arrows for that player. In the Linux app, the arrows would do nothing, and Space would turn the page
 * after a click on the line of time. Whoever goes through the buttons of the player with Tab presses those instead.
 * Chrome keeps all of these keys to itself.
 */
function playerKey(event: KeyboardEvent): void {
  const key = nameOf(event)
  if (key === 'Tab') player = undefined
  if (!player || event.target !== player) return
  if (key === 'ArrowRight') player.currentTime += 10
  else if (key === 'ArrowLeft') player.currentTime -= 10
  else if (key !== 'Space') return
  else if (player.paused) void player.play().catch(() => {})
  else player.pause()
  event.preventDefault()
}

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
  const page = pageBox() ?? document.querySelector<HTMLElement>('.page-fill iframe')
  if (!page || document.querySelector(asking)) return
  page.tabIndex = Math.max(page.tabIndex, -1)
  page.focus({ preventScroll: true })
}

/** After a click on a button above a text, the keys still scroll the text. Whoever goes there with Tab stays there. */
function stayInText(event: MouseEvent): void {
  // The menu of a button is inside of the bar as well, and does what every menu does.
  const place = event.target instanceof Element && event.target.closest('dialog, .reader-tools')
  if (place && !place.matches('dialog')) event.preventDefault()
}

/** Goes through the rows of a list without opening one. */
function focusRow(event: KeyboardEvent, step: 1 | -1): void {
  const rows = [...document.querySelectorAll<HTMLElement>('.list .row')]
  const at = rows.indexOf(document.activeElement as HTMLElement)
  if (at < 0 && document.querySelector('.reader')) return
  const isInSight = (row: HTMLElement | undefined) => {
    const { top = 0, bottom = 0 } = row?.getBoundingClientRect() ?? {}
    return bottom > 160 && top < innerHeight
  }
  // After Page Down, the row with the focus is far away, and nobody wants to go back there.
  const next = isInSight(rows[at])
    ? rows[at + step]
    : step > 0
      ? rowsInSight().find(isInSight)
      : rowsInSight().findLast(isInSight)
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
    // An article takes the focus by itself. Only whoever uses keys wants to see it there.
    const root = document.documentElement
    const onKeys = () => root.toggleAttribute('data-keys', true)
    const onPointer = ({ target }: PointerEvent) => {
      root.removeAttribute('data-keys')
      player = target instanceof HTMLMediaElement ? target : undefined
    }
    addEventListener('keydown', onKeys, { capture: true })
    addEventListener('pointerdown', onPointer, { capture: true })
    addEventListener('mousedown', stayInText)
    addEventListener('keydown', focusPage, { capture: true })
    addEventListener('keydown', playerKey, { capture: true })
    addEventListener('keydown', onKey)
    return () => {
      removeEventListener('keydown', onKeys, { capture: true })
      removeEventListener('pointerdown', onPointer, { capture: true })
      removeEventListener('mousedown', stayInText)
      removeEventListener('keydown', focusPage, { capture: true })
      removeEventListener('keydown', playerKey, { capture: true })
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
    'Ctrl+p': () => print(),
    'Ctrl+w': () => wish('close'),
    'Ctrl+q': () => wish('quit'),
    F11: () => wish('full'),
  }
}

const press = (button: string) => {
  const found = document.querySelector<HTMLButtonElement>(`${button}:enabled`)
  found?.click()
  return Boolean(found)
}

/** Home stays hidden behind another page, and in a narrow window an article behind the assistant. */
const inSight = (buttons: string) =>
  [...document.querySelectorAll<HTMLElement>(buttons)].filter((button) => button.checkVisibility())

/** For whoever does not see the change. */
function say(text: string): void {
  const place = document.querySelector('#said')
  if (place) place.textContent = text
}

/** One page down in the article, and at its end the next one. With Shift it goes up. */
function turnPage(event: KeyboardEvent, openNext: () => void): void {
  const box = document.querySelector('.reader')
  if (!box || (event.target as HTMLElement).closest('button, a, summary')) return
  event.preventDefault()
  const page = box.clientHeight * 0.85
  const isEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4
  const more = box.querySelector<HTMLButtonElement>('[data-whole]')
  if (event.shiftKey) box.scrollBy({ top: -page, behavior: smooth() })
  else if (isEnd && more) more.click()
  else if (isEnd) openNext()
  else box.scrollBy({ top: page, behavior: smooth() })
}

/** What the mouse has behind three dots, for the article with the focus or the open one. */
function openMenu(): void {
  const row = document.activeElement?.closest<HTMLElement>(':is(.row, .story)[data-id]')
  const article = knownArticle(row?.dataset.id ?? '')
  if (!row || !article) {
    inSight('.reader-tools [aria-haspopup]').at(-1)?.click()
    return
  }
  const { left, bottom } = row.getBoundingClientRect()
  held.set({ article, x: left + 24, y: Math.min(bottom - 12, innerHeight) })
}

/** The summary above or below the open one. */
function openSummary(step: 1 | -1): void {
  const rows = [...document.querySelectorAll<HTMLElement>('.list .row')]
  const next = rows[rows.findIndex((row) => row.ariaCurrent) + step]
  if (!next) return
  // The keys that scroll belong to the summary, wherever the focus was.
  document.querySelector<HTMLElement>('#main')?.focus({ preventScroll: true })
  next.scrollIntoView({ block: 'nearest' })
  // From one to the next, the way back still leads to the list.
  navigate(parseRoute(next.getAttribute('href') ?? ''), { replace: Boolean(readRoute().id) })
}

/** Pages without a list have no next article. */
function openNext(step: 1 | -1): void {
  const { view, article } = readRoute()
  if (article || view === 'home' || isList(view)) openNeighbor(step)
  else if (view === 'summaries') openSummary(step)
}

/** The next feed with something to read, in the order of the feed list. */
function feedAround(route: Route, data: Parameters<typeof feedsInOrder>[0], step: 1 | -1) {
  const all = feedsInOrder(data)
  const at = all.findIndex(({ id }) => route.view === 'feed' && id === route.id)
  const rest = step > 0 ? all.slice(at + 1) : all.slice(0, Math.max(at, 0)).reverse()
  return rest.find(({ unread }) => unread > 0)
}

/** What each key does. The list of them is in views/settings/More.tsx. */
export function useShortcuts(help: () => void) {
  const route = useRoute()
  const client = useClient()
  const actions = useArticleActions()
  const check = useCheck()
  const textSize = useTextSize()
  /** The open article, or the one that has the focus in a list. */
  const here = () => route.article ?? focused()
  const whole = async () => {
    const id = here()
    if (!id) return undefined
    return queries.fetchQuery(queryOf(client, 'articles.get', { id })).catch((error) => {
      toast(messageOf(error), { tone: 'error' })
      return undefined
    })
  }
  /** For most keys, what its list knows is enough, and that is here without a connection too. */
  const article = async () => knownArticle(here() ?? '') ?? whole()
  /** The next key belongs to the page that opens, and not to what had the focus on the one before. */
  const goTo = (next: Route) => {
    document.querySelector<HTMLElement>('#main')?.focus({ preventScroll: true })
    navigate(next)
  }
  const go = (view: Route['view']) => () => goTo({ view })
  const openFeedAround = async (step: 1 | -1) => {
    const next = feedAround(
      route,
      await queries.ensureQueryData(queryOf(client, 'feeds.list', {})),
      step,
    )
    if (!next) return
    goTo({ view: 'feed', id: next.id })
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
    ...windowKeys(check, search),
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
    Space: (event) => turnPage(event, () => openNext(1)),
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
      say(t(now.read ? 'Marked as unread' : 'Marked as read'))
    },
    s: async () => {
      const now = await article()
      if (!now) return
      await actions.bookmark(now.id, !now.bookmarked)
      say(t(now.bookmarked ? 'Bookmark removed' : 'Bookmarked'))
    },
    l: async () => {
      const reading = speech.get()
      if (reading && (!route.article || reading.place.article === route.article))
        return pause(!reading.isPaused)
      // A summary and the briefing have a button for it.
      if (!here()) return inSight('[data-listen]')[0]?.click()
      const now = await whole()
      if (!now || !canListen()) return
      const { readAloud } = await import('@flugpost/app/article')
      void readAloud(client, now)
    },
    v: async () => {
      const now = await article()
      if (now) actions.openOriginal(now)
    },
    a: (event) => {
      event.preventDefault()
      askAssistant(here())
      // It may be open already beside what someone reads.
      document.querySelector<HTMLElement>('.chat-panel textarea')?.focus()
    },
    c: () => {
      if (!press('[data-compare]') && route.article) toast(t('There is no other version of this'))
    },
    e: () => {
      if (!press('[data-edits]') && route.article) toast(t('The website has not changed this'))
    },
    // The first menu above an article. A summary only has the other one.
    w: () => inSight('article .reader-tools [aria-haspopup]')[0]?.click(),
    '.': openMenu,
    '+': () => textSize.more?.(),
    '-': () => textSize.less?.(),
    A: () => press('[data-mark-all]'),
    r: check,
    z: () => {
      if (undoLast()) say(t('Undone'))
      else toast(t('Nothing to undo'))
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
