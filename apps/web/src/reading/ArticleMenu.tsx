import { langOf } from '@flugpost/app/content'
import { useData } from '@flugpost/app/data'
import { discussionOf } from '@flugpost/app/discussion'
import { t } from '@flugpost/app/language'
import { useMarkAbove } from '@flugpost/app/lists'
import { store } from '@flugpost/app/store'
import { toast } from '@flugpost/app/toast'
import type { ArticleRow } from '@flugpost/core'
import { BookOpen, Link, ListChecks, MessagesSquare, Rss } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { isTouch, platform } from '../app/platform.ts'
import { isList, navigate, readRoute } from '../app/router.ts'
import { ActionList } from '../ui/menu.tsx'
import { keepTaps } from '../ui/taps.ts'
import { openPage, useArticleActions } from './actions.ts'
import { articleAt, useQuickActions } from './quick.tsx'

interface Held {
  article: ArticleRow
  x: number
  y: number
}
/** The article that was held, or clicked with the right button in the desktop app. */
export const held = store<Held | undefined>(undefined)

const holdTime = 450
const steady = 10

/**
 * What an icon means. A mouse sees it beside the icon, and a finger that holds it sees it as a message. For a screen
 * reader it may have another name, such as "Bookmarked" for the one that removes the bookmark.
 */
function nameAt(target: EventTarget | null): string | undefined {
  const button = target instanceof Element ? target.closest('button') : null
  const hasWords = [...(button?.childNodes ?? [])].some(
    (part) => part.textContent?.trim() && !(part instanceof Element && !part.checkVisibility()),
  )
  if (!button || hasWords) return undefined
  return button.title.replace(/ \((?:Shift\+)?.\)$/, '') || button.ariaLabel || undefined
}

function useHold(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let hold: (() => void) | undefined
    let from: PointerEvent | undefined
    let wasHeld = false
    const stop = () => {
      clearTimeout(timer)
      hold = undefined
    }
    const onDown = (event: PointerEvent) => {
      stop()
      from = event
      wasHeld = false
      if (event.pointerType === 'mouse' || !event.isPrimary) return
      const article = articleAt(event.target)
      const name = article ? undefined : nameAt(event.target)
      if (!article && !name) return
      hold = () => {
        stop()
        wasHeld = true
        if (article) held.set({ article, x: event.clientX, y: event.clientY })
        else if (name) toast(name)
      }
      wait(holdTime)
    }
    // After a busy moment, the timer may come before the news that the finger has left long ago.
    const wait = (time: number) => {
      const due = performance.now() + time
      timer = setTimeout(() => (performance.now() - due > 30 ? wait(100) : hold?.()), time)
    }
    // Then the timer comes too late, but the finger still knows how long it was there.
    const onUp = ({ timeStamp }: PointerEvent) => {
      if (from && timeStamp - from.timeStamp > holdTime) hold?.()
      stop()
    }
    const onMove = ({ clientX, clientY }: PointerEvent) => {
      if (from && Math.hypot(clientX - from.clientX, clientY - from.clientY) > steady) stop()
    }
    // The finger may slide on to the menu that has just opened. That is no swipe, and does not pull the page behind it.
    const onHeld = (event: Event) => {
      if (wasHeld) event.stopPropagation()
    }
    // When it has slid, the browser would not count the first tap in the menu.
    const onLetGo = () => {
      if (wasHeld) keepTaps()
    }
    // Letting go is not a tap on the article. A click by a key or by TalkBack has no count, and is meant.
    const onClick = (event: MouseEvent) => {
      if (!wasHeld || event.detail === 0) return
      wasHeld = false
      event.preventDefault()
      event.stopPropagation()
    }
    const onMenu = (event: MouseEvent) => {
      // TalkBack and the menu key count as a mouse, also right after a finger. WebKit does not tell what it was.
      const { pointerType = from?.pointerType } = event as PointerEvent
      const isFinger = pointerType === 'touch' || pointerType === 'pen'
      // In a browser, the right button offers to open the article in a new tab.
      if (!isFinger && !isTouch() && platform().kind !== 'desktop') return
      const article = articleAt(event.target)
      if (!article) return
      event.preventDefault()
      if (!isFinger) held.set({ article, x: event.clientX, y: event.clientY })
    }
    const listeners = new AbortController()
    const { signal } = listeners
    document.addEventListener('pointerdown', onDown, { signal })
    document.addEventListener('pointermove', onMove, { signal })
    for (const move of ['pointermove', 'touchmove'])
      document.addEventListener(move, onHeld, { signal, capture: true, passive: true })
    document.addEventListener('pointerup', onUp, { signal })
    document.addEventListener('pointercancel', stop, { signal })
    document.addEventListener('touchend', onLetGo, { signal, passive: true })
    document.addEventListener('click', onClick, { signal, capture: true })
    document.addEventListener('contextmenu', onMenu, { signal })
    return () => {
      stop()
      listeners.abort()
    }
  }, [])
}

/**
 * For whoever wants articles on their website, a click in a list or on Home leads there and not into the reader. In the
 * desktop app the middle button does so too, where a browser would open a new tab.
 */
function useWebsites(isOn: boolean): void {
  const actions = useArticleActions()
  const latest = useRef(actions)
  latest.current = actions
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const { target, defaultPrevented, button, ctrlKey, metaKey, shiftKey } = event
      const isNewTab = button === 1 || ctrlKey || metaKey
      const leads = isNewTab ? platform().kind === 'desktop' : isOn && button === 0 && !shiftKey
      if (defaultPrevented || !leads) return
      const link = target instanceof Element ? target.closest('.row, .story') : null
      const article = articleAt(link)
      if (!article?.url) return
      event.preventDefault()
      latest.current.openOriginal(article)
    }
    const listeners = new AbortController()
    for (const kind of ['click', 'auxclick'] as const)
      document.addEventListener(kind, onClick, { capture: true, signal: listeners.signal })
    return () => listeners.abort()
  }, [isOn])
}

/** What one can do with an article without opening it. */
export function ArticleMenu() {
  useHold()
  const { data: settings } = useData('settings.get')
  useWebsites(settings?.openOriginal ?? false)
  const now = held.use()
  const latest = useRef(now)
  if (now) latest.current = now
  const actionsOf = useQuickActions()
  const markAbove = useMarkAbove()
  const { copyLink } = useArticleActions()
  const { data: feeds } = useData('feeds.list')
  const { article, x = 0, y = 0 } = latest.current ?? {}
  if (!article) return null
  const { feedId } = article
  const { read, bookmark, ask, send, share, site } = actionsOf(article)
  const discussion = discussionOf(article)
  const above = !isTouch() && isList(readRoute().view) ? markAbove(article.id) : undefined
  return (
    <ActionList
      label={t('Article')}
      title={article.title || article.excerpt}
      lang={langOf(article, 'title')}
      open={Boolean(now)}
      onClose={() => held.set(undefined)}
      place={() => ({ left: x, right: x, top: y, bottom: y })}
      align="start"
      items={[
        settings?.openOriginal && {
          label: t('Open in Flugpost'),
          icon: <BookOpen />,
          run: () => navigate({ ...readRoute(), article: article.id }),
        },
        read,
        bookmark,
        above && {
          label: t('Mark all above as read'),
          icon: <ListChecks />,
          disabled: above.count === 0,
          run: () => void above.run(),
        },
        ask,
        'line',
        send,
        share ??
          (article.url
            ? { label: t('Copy the link'), icon: <Link />, run: () => void copyLink(article) }
            : undefined),
        site,
        discussion &&
          !discussion.isItself && {
            label: discussion.label,
            icon: <MessagesSquare />,
            run: () => openPage(discussion.url),
          },
        {
          label: feeds?.feeds.find((feed) => feed.id === feedId)?.title ?? article.feedTitle,
          icon: <Rss />,
          run: () => navigate({ view: 'feed', id: feedId }),
        },
      ]}
    />
  )
}
