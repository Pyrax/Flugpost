import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { toast } from '@flugpost/app/toast'
import type { ArticleRow } from '@flugpost/core'
import { BookOpen, Rss } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { platform } from '../app/platform.ts'
import { navigate, readRoute } from '../app/router.ts'
import { ActionList } from '../ui/menu.tsx'
import { useArticleActions } from './actions.ts'
import { articleAt, useQuickActions } from './quick.tsx'

interface Held {
  article: ArticleRow
  x: number
  y: number
}
/** The article that was held, or clicked with the right button in the desktop app. */
const held = store<Held | undefined>(undefined)

const holdTime = 450
const steady = 10

/** What an icon means. A mouse sees it beside the icon, and a finger that holds it sees it as a message. */
function nameAt(target: EventTarget | null): string | undefined {
  const button = target instanceof Element ? target.closest('button') : null
  const hasWords = [...(button?.childNodes ?? [])].some(
    (part) => part.textContent?.trim() && !(part instanceof Element && !part.checkVisibility()),
  )
  if (!button || hasWords) return undefined
  return (button.ariaLabel ?? button.title.replace(/ \(.\)$/, '')) || undefined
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
      timer = setTimeout(hold, holdTime)
    }
    // While the page is busy, the timer comes too late, but the finger still knows how long it was there.
    const onUp = ({ timeStamp }: PointerEvent) => {
      if (from && timeStamp - from.timeStamp > holdTime) hold?.()
      stop()
    }
    const onMove = ({ clientX, clientY }: PointerEvent) => {
      if (from && Math.hypot(clientX - from.clientX, clientY - from.clientY) > steady) stop()
    }
    // Letting go is not a tap on the article.
    const onClick = (event: MouseEvent) => {
      if (!wasHeld) return
      wasHeld = false
      event.preventDefault()
      event.stopPropagation()
    }
    const onMenu = (event: MouseEvent) => {
      const isTouch = from && from.pointerType !== 'mouse'
      // In a browser, the right button offers to open the article in a new tab.
      if (!isTouch && platform().kind !== 'desktop') return
      const article = articleAt(event.target)
      if (!article) return
      event.preventDefault()
      if (!isTouch) held.set({ article, x: event.clientX, y: event.clientY })
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerup', onUp)
    document.addEventListener('pointercancel', stop)
    document.addEventListener('click', onClick, { capture: true })
    document.addEventListener('contextmenu', onMenu)
    return () => {
      stop()
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('pointercancel', stop)
      document.removeEventListener('click', onClick, { capture: true })
      document.removeEventListener('contextmenu', onMenu)
    }
  }, [])
}

/** For whoever wants articles on their website, a tap in a list or on Home leads there and not into the reader. */
function useWebsites(isOn: boolean): void {
  const actions = useArticleActions()
  const latest = useRef(actions)
  latest.current = actions
  useEffect(() => {
    if (!isOn) return
    const onClick = (event: MouseEvent) => {
      const { target, defaultPrevented, button, ctrlKey, metaKey, shiftKey } = event
      if (defaultPrevented || button !== 0 || ctrlKey || metaKey || shiftKey) return
      const link = target instanceof Element ? target.closest('.row, .story') : null
      const article = articleAt(link)
      if (!article?.url) return
      event.preventDefault()
      latest.current.openOriginal(article)
      if (!article.read) void latest.current.readStory(article, true)
    }
    document.addEventListener('click', onClick, { capture: true })
    return () => document.removeEventListener('click', onClick, { capture: true })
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
  const { data: feeds } = useData('feeds.list')
  const { article, x = 0, y = 0 } = latest.current ?? {}
  if (!article) return null
  const { feedId } = article
  return (
    <ActionList
      label={t('Article')}
      title={article.title || article.excerpt}
      open={Boolean(now)}
      onClose={() => held.set(undefined)}
      place={() => ({ left: x, right: x, top: y, bottom: y })}
      align="start"
      items={() => {
        const { read, bookmark, ask, send, share, site } = actionsOf(article)
        return [
          settings?.openOriginal && {
            label: t('Open in Flugpost'),
            icon: <BookOpen />,
            run: () => navigate({ ...readRoute(), article: article.id }),
          },
          read,
          bookmark,
          ask,
          'line',
          send,
          share,
          site,
          {
            label: feeds?.feeds.find((feed) => feed.id === feedId)?.title ?? t('Feed'),
            icon: <Rss />,
            run: () => navigate({ view: 'feed', id: feedId }),
          },
        ]
      }}
    />
  )
}
