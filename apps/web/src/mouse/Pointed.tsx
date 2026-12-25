import { knownArticle, queries } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { shown } from '@flugpost/app/shown'
import { Ellipsis } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { held } from '../reading/ArticleMenu.tsx'
import { articleAt, useQuickActions } from '../reading/quick.tsx'

/** A photo that is narrower than this has no room for the buttons. */
const wide = 180

interface Place {
  id: string
  /** The corner on the right that the buttons stand in. */
  corner: 'top' | 'bottom'
  right: number
  y: number
}

function placeOf(box: Element, row: Element, id: string): Place {
  const outer = box.getBoundingClientRect()
  // Some photos reach beyond the frame that shows them.
  const photo = row.matches('.story')
    ? row.querySelector('.window-frame, .photo')?.getBoundingClientRect()
    : undefined
  const isOnPhoto = photo && photo.width > wide
  const { top, bottom, right } = isOnPhoto ? photo : row.getBoundingClientRect()
  return {
    id,
    corner: isOnPhoto ? 'top' : 'bottom',
    right: outer.left + box.clientWidth - right,
    y: (isOnPhoto ? top : bottom) - outer.top + box.scrollTop,
  }
}

const onQueries = (changed: () => void) => queries.getQueryCache().subscribe(changed)

/** The buttons at the article below the mouse, in a list and on Home. A finger swipes and holds instead. */
export function Pointed() {
  const bar = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<Place>()
  const id = place?.id
  const article = useSyncExternalStore(
    onQueries,
    useCallback(() => (id ? knownArticle(id) : undefined), [id]),
  )
  const actionsOf = useQuickActions()

  useEffect(() => {
    const box = bar.current?.parentElement
    if (!box) return
    const onOver = ({ pointerType, target }: PointerEvent) => {
      if (pointerType !== 'mouse' || bar.current?.contains(target as Node)) return
      const row = target instanceof Element && target.closest('.row, .story')
      const id = row && articleAt(row)?.id
      setPlace((now) => (id ? (now?.id === id ? now : placeOf(box, row, id)) : undefined))
    }
    // When a list is loaded again, its articles move, and the buttons stay with theirs.
    const follow = () =>
      setPlace((now) => {
        const row = now && box.querySelector(`:is(.row, .story)[data-id="${CSS.escape(now.id)}"]`)
        return row ? placeOf(box, row, now.id) : undefined
      })
    const clear = () => setPlace(undefined)
    const listeners = new AbortController()
    const { signal } = listeners
    box.addEventListener('pointerover', onOver, { signal })
    box.addEventListener('pointerleave', clear, { signal })
    addEventListener('resize', clear, { signal })
    const leave = shown.subscribe(follow)
    return () => {
      listeners.abort()
      leave()
    }
  }, [])

  const actions = article ? actionsOf(article) : {}
  return (
    // The keyboard has a key for each of them, and a mouse that clicks here leaves the focus where it was.
    <div
      ref={bar}
      role="toolbar"
      aria-label={t('Article')}
      className="pointed"
      data-corner={place?.corner}
      hidden={!article}
      style={place && { right: place.right, top: place.y }}
      onMouseDown={(event) => event.preventDefault()}
    >
      {(['read', 'bookmark'] as const).map((name) => {
        const { label, icon, run } = actions[name] ?? {}
        return (
          <button
            key={name}
            type="button"
            tabIndex={-1}
            aria-label={label}
            title={label}
            onClick={run}
          >
            {icon}
          </button>
        )
      })}
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('More')}
        title={t('More')}
        onClick={({ currentTarget }) => {
          const { right: x, bottom: y } = currentTarget.getBoundingClientRect()
          if (article) held.set({ article, x, y })
        }}
      >
        <Ellipsis />
      </button>
    </div>
  )
}
