import { openChat } from '@flugpost/app/chat'
import { knownArticle, useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { parseRoute } from '@flugpost/app/route'
import { store } from '@flugpost/app/store'
import type { ArticleRow } from '@flugpost/core'
import {
  Bookmark,
  BookmarkX,
  ExternalLink,
  Mail,
  MailOpen,
  MessageCircle,
  Rss,
  Send,
  Share2,
} from 'lucide-react'
import { useEffect, useRef } from 'react'
import { platform } from '../app/platform.ts'
import { navigate } from '../app/router.ts'
import { ActionList } from '../ui/menu.tsx'
import { canShare, useArticleActions } from './actions.ts'
import { sendTo } from './SendTo.tsx'

interface Held {
  article: ArticleRow
  x: number
  y: number
}
/** The article that was held, or clicked with the right button in the desktop app. */
const held = store<Held | undefined>(undefined)

const holdTime = 450
const steady = 10

/** Every link to an article can be held, in lists and on Home. */
function articleAt(target: EventTarget | null): ArticleRow | undefined {
  const link = target instanceof Element && target.closest('#main a[href^="#"]')
  const id = link && parseRoute(link.getAttribute('href') ?? '').article
  return id ? knownArticle(id) : undefined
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
      if (!article) return
      hold = () => {
        stop()
        wasHeld = true
        held.set({ article, x: event.clientX, y: event.clientY })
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

/** What one can do with an article without opening it. */
export function ArticleMenu() {
  useHold()
  const now = held.use()
  const latest = useRef(now)
  if (now) latest.current = now
  const actions = useArticleActions()
  const { data: feeds } = useData('feeds.list')
  const { article, x = 0, y = 0 } = latest.current ?? {}
  if (!article) return null
  const { id, read, bookmarked, url, feedId } = article
  return (
    <ActionList
      label={t('Article')}
      title={article.title || article.excerpt}
      open={Boolean(now)}
      onClose={() => held.set(undefined)}
      place={() => ({ left: x, right: x, top: y, bottom: y })}
      align="start"
      items={() => [
        {
          label: read ? t('Mark as unread') : t('Mark as read'),
          icon: read ? <Mail /> : <MailOpen />,
          run: () => void actions.readStory(article, !read),
        },
        {
          label: bookmarked ? t('Remove the bookmark') : t('Bookmark'),
          icon: bookmarked ? <BookmarkX /> : <Bookmark />,
          run: () => void actions.bookmark(id, !bookmarked),
        },
        {
          label: t('Ask the assistant'),
          icon: <MessageCircle />,
          run: () => openChat({ articleId: id }),
        },
        'line',
        { label: t('Send to'), icon: <Send />, run: () => sendTo.set(id) },
        Boolean(url) &&
          canShare() && {
            label: t('Share'),
            icon: <Share2 />,
            run: () => actions.share(article),
          },
        Boolean(url) && {
          label: t('Open the website'),
          icon: <ExternalLink />,
          run: () => actions.openOriginal(article),
        },
        {
          label: feeds?.feeds.find((feed) => feed.id === feedId)?.title ?? t('Feed'),
          icon: <Rss />,
          run: () => navigate({ view: 'feed', id: feedId }),
        },
      ]}
    />
  )
}
