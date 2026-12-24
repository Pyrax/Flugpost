import { t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { useRef, useState } from 'react'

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

/** The edge between the list and the article. The mouse or the arrow keys move it, a double click or Enter puts it back. */
export function ListEdge() {
  const start = useRef(0)
  /** How much of the window the list takes, in percent, for whoever hears it. */
  const [part, setPart] = useState(0)
  const measure = (edge: HTMLElement) => setPart(Math.round((100 * widthOf(edge)) / innerWidth))
  return (
    // biome-ignore lint/a11y/useSemanticElements: a line cannot be moved
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t('Width of the list')}
      aria-valuenow={part}
      className="list-edge"
      // The text beside it is not selected, and the keys still belong to the list.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={({ currentTarget, pointerId, clientX }) => {
        currentTarget.setPointerCapture(pointerId)
        start.current = widthOf(currentTarget) - clientX
      }}
      onPointerMove={({ currentTarget, pointerId, clientX }) => {
        if (currentTarget.hasPointerCapture(pointerId)) listWidth.set(start.current + clientX)
      }}
      onDoubleClick={() => listWidth.set(0)}
      onFocus={({ currentTarget }) => measure(currentTarget)}
      onKeyDown={(event) => {
        const { key, currentTarget } = event
        const step = { ArrowLeft: -20, ArrowRight: 20 }[key]
        if (!step && key !== 'Enter') return
        // Everywhere else the arrows open the next article.
        event.preventDefault()
        listWidth.set(step ? widthOf(currentTarget) + step : 0)
        requestAnimationFrame(() => measure(currentTarget))
      }}
    />
  )
}
