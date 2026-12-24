import { useMarks } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import type { ArticleRow } from '@flugpost/core'
import { Bookmark, BookmarkX, Mail, MailOpen } from 'lucide-react'
import { type CSSProperties, useEffect, useRef, useState } from 'react'

const far = 84
const slack = 14
const back = 200

interface Swipe {
  article: ArticleRow
  isRight: boolean
  top: number
  height: number
}

/**
 * Lets the rows around it move with the finger: to the right for read, to the left for a bookmark. What letting go
 * would do shows beside the row.
 */
export function Swipes({ articles }: { articles: ArticleRow[] }) {
  const under = useRef<HTMLDivElement>(null)
  const marks = useMarks()
  const [swipe, setSwipe] = useState<Swipe>()
  const run = ({ article, isRight }: Swipe) =>
    isRight
      ? void marks.readStory(article, !article.read)
      : void marks.bookmark(article.id, !article.bookmarked)
  const latest = useRef({ articles, run })
  latest.current = { articles, run }

  useEffect(() => {
    const box = under.current?.parentElement
    if (!box) return
    let row: HTMLElement | null = null
    let from = { x: 0, id: 0 }
    let now: Swipe | undefined
    let timer: ReturnType<typeof setTimeout> | undefined

    const move = (by: number, isLetGo = false) => {
      row?.style.setProperty('transition', isLetGo ? `transform ${back}ms ease-out` : 'none')
      row?.style.setProperty('transform', `translateX(${by}px)`)
      under.current?.style.setProperty('--by', `${Math.abs(by)}px`)
    }
    const clear = () => {
      clearTimeout(timer)
      row?.style.removeProperty('transition')
      row?.style.removeProperty('transform')
      row = null
      now = undefined
      setSwipe(undefined)
    }
    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' || !event.isPrimary) return
      if (row) clear()
      row = event.target instanceof Element ? event.target.closest<HTMLElement>('.row') : null
      from = { x: event.clientX, id: event.pointerId }
    }
    const onMove = (event: PointerEvent) => {
      if (!row || event.pointerId !== from.id || timer !== undefined) return
      const moved = event.clientX - from.x
      if (!now && Math.abs(moved) < slack) return
      const isRight = moved > 0
      if (now?.isRight !== isRight) {
        const article = latest.current.articles.find(({ id }) => id === row?.dataset.id)
        if (!article) return
        now = { article, isRight, top: row.offsetTop, height: row.offsetHeight }
        setSwipe(now)
      }
      // Beyond the point that counts, the row follows more slowly.
      const free = Math.max(-far, Math.min(far, moved))
      move(free + (moved - free) * 0.25)
      under.current?.toggleAttribute('data-ready', Math.abs(moved) >= far)
    }
    const onEnd = (event: PointerEvent) => {
      if (!row || event.pointerId !== from.id || timer !== undefined) return
      if (!now) {
        row = null
        return
      }
      if (event.type === 'pointerup' && Math.abs(event.clientX - from.x) >= far)
        latest.current.run(now)
      move(0, true)
      timer = setTimeout(() => {
        clear()
        timer = undefined
      }, back)
    }
    box.addEventListener('pointerdown', onDown)
    box.addEventListener('pointermove', onMove)
    box.addEventListener('pointerup', onEnd)
    box.addEventListener('pointercancel', onEnd)
    return () => {
      clear()
      box.removeEventListener('pointerdown', onDown)
      box.removeEventListener('pointermove', onMove)
      box.removeEventListener('pointerup', onEnd)
      box.removeEventListener('pointercancel', onEnd)
    }
  }, [])

  // Letting go changes the article at once, but the sign keeps saying what happened.
  const { article, isRight, top = 0, height = 0 } = swipe ?? {}
  return (
    <div
      ref={under}
      className="swipe"
      data-side={isRight ? 'right' : 'left'}
      hidden={!article}
      aria-hidden="true"
      style={{ top, height } as CSSProperties}
    >
      {article &&
        (isRight ? (
          <>
            {article.read ? <Mail /> : <MailOpen />}
            {article.read ? t('Unread') : t('Read')}
          </>
        ) : (
          <>
            {article.bookmarked ? <BookmarkX /> : <Bookmark />}
            {article.bookmarked ? t('Remove') : t('Bookmark')}
          </>
        ))}
    </div>
  )
}
