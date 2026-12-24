import { Suspense, useEffect, useRef, useState } from 'react'
import { FeedTools, FolderTools } from '../app/parts.tsx'
import { platform } from '../app/platform.ts'
import { parseRoute, type Route } from '../app/router.ts'
import { useDrag } from './drag.ts'

const rowAt = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>('.tree-row[href]') : null

/** The menu of the feed or folder below the mouse, in the list of them. In the desktop app the right button opens it. */
export function PointedFeed() {
  const tools = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState<Route & { top: number }>()
  useDrag(tools)
  useEffect(() => {
    const box = tools.current?.parentElement
    if (!box) return
    // The menu and the windows that it opens belong to the feed where they came from.
    const isUsed = (target: EventTarget | null) =>
      tools.current?.contains(target as Node) || document.querySelector('dialog[open]')
    const onOver = ({ pointerType, target }: PointerEvent) => {
      if (pointerType !== 'mouse' || isUsed(target)) return
      const row = rowAt(target)
      const route = row && parseRoute(row.getAttribute('href') ?? '')
      const topOf = (element: Element) => element.getBoundingClientRect().top
      setNow(
        row && route?.id ? { ...route, top: topOf(row) - topOf(box) + box.scrollTop } : undefined,
      )
    }
    const onLeave = ({ target }: PointerEvent) => !isUsed(target) && setNow(undefined)
    const onMenu = (event: MouseEvent) => {
      if (platform().kind !== 'desktop' || !rowAt(event.target)) return
      event.preventDefault()
      tools.current?.querySelector('button')?.click()
    }
    const listeners = new AbortController()
    const { signal } = listeners
    box.addEventListener('pointerover', onOver, { signal })
    box.addEventListener('pointerleave', onLeave, { signal })
    box.addEventListener('contextmenu', onMenu, { signal })
    return () => listeners.abort()
  }, [])
  const { view, id, top } = now ?? {}
  return (
    <div ref={tools} className="pointed-feed" style={{ top }}>
      {id && (
        <Suspense>
          {view === 'feed' ? <FeedTools key={id} id={id} /> : <FolderTools key={id} id={id} />}
        </Suspense>
      )}
    </div>
  )
}
