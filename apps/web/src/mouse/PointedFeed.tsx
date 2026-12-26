import { Suspense, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { FeedTools, FolderTools } from '../app/parts.tsx'
import { platform } from '../app/platform.ts'
import { parseRoute, type Route } from '../app/router.ts'
import { wait } from '../app/wait.ts'
import { useDrag } from './drag.ts'

const rowAt = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>('.tree-row[href]') : null

/**
 * The menu of the feed or folder below the mouse, in the list of them. In the desktop app the right button and the menu
 * key open it.
 */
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
    const pointAt = (row: HTMLElement | null) => {
      const route = row && parseRoute(row.getAttribute('href') ?? '')
      const topOf = (element: Element) => element.getBoundingClientRect().top
      setNow(
        row && route?.id ? { ...route, top: topOf(row) - topOf(box) + box.scrollTop } : undefined,
      )
    }
    const onOver = ({ pointerType, target }: PointerEvent) => {
      if (pointerType === 'mouse' && !isUsed(target)) pointAt(rowAt(target))
    }
    const onLeave = ({ target }: PointerEvent) => !isUsed(target) && setNow(undefined)
    const onMenu = async (event: MouseEvent) => {
      const row = rowAt(event.target)
      if (platform().kind !== 'desktop' || !row) return
      event.preventDefault()
      flushSync(() => pointAt(row))
      const button = () => tools.current?.querySelector('button')
      // It is loaded the first time.
      for (let turn = 0; turn < 40 && !button(); turn++) await wait(25)
      button()?.click()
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
          {view === 'feed' ? (
            <FeedTools key={id} id={id} />
          ) : (
            <FolderTools key={id} id={id} canMove />
          )}
        </Suspense>
      )}
    </div>
  )
}
