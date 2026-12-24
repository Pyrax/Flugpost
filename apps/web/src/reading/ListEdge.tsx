import { t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { useRef } from 'react'

/** How many pixels wide someone made the list here, or 0 for the usual width. */
const listWidth = store(0, 'list-width')
const show = () => {
  const width = listWidth.get()
  document.documentElement.style.setProperty('--list-width', width ? `${width}px` : null)
}
show()
listWidth.subscribe(show)

const widthOf = (edge: HTMLElement) =>
  edge.parentElement?.querySelector<HTMLElement>('.list')?.offsetWidth ?? 0

/** The same limits as in widths.css, so that what is kept is what someone saw. */
const widen = (width: number) => listWidth.set(Math.max(320, Math.min(width, innerWidth - 800)))

/** The edge between the list and the article. The mouse or the arrow keys move it, a double click puts it back. */
export function ListEdge() {
  const start = useRef(0)
  return (
    // biome-ignore lint/a11y/useSemanticElements: a line cannot be moved
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t('Width of the list')}
      aria-valuenow={listWidth.use()}
      className="list-edge"
      // The text beside it is not selected, and the keys still belong to the list.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={({ currentTarget, pointerId, clientX }) => {
        currentTarget.setPointerCapture(pointerId)
        start.current = widthOf(currentTarget) - clientX
      }}
      // After a right click, WebKitGTK does not say when the button went up.
      onPointerMove={({ currentTarget, pointerId, clientX, buttons }) => {
        if (buttons === 1 && currentTarget.hasPointerCapture(pointerId))
          widen(start.current + clientX)
      }}
      onDoubleClick={() => listWidth.set(0)}
      onKeyDown={(event) => {
        const step = { ArrowLeft: -20, ArrowRight: 20 }[event.key]
        if (!step) return
        // Everywhere else these keys open the next article.
        event.preventDefault()
        widen(widthOf(event.currentTarget) + step)
      }}
    />
  )
}
