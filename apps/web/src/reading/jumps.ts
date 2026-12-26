import { type RefObject, useEffect, useState } from 'react'
import { useLayer } from '../app/router.ts'
import { coveredIn } from '../app/scroll.ts'

/** How much of the text is in sight below the buttons. */
const heightOf = (box: Element) => box.clientHeight - coveredIn(box)

/** Where a place begins, in screens below the first line in sight. */
function placeIn(box: Element, place: Element): number {
  const top = box.getBoundingClientRect().top + coveredIn(box)
  return (place.getBoundingClientRect().top - top) / heightOf(box)
}

/** Whether a place is in sight, or at most so many screens away. */
function isNear(box: Element, place: Element, screens = 0): boolean {
  const at = placeIn(box, place)
  return place.isConnected && at > -screens && at < 1 + screens
}

/** Shows for a moment where a place is, and scrolls to it unless there is no need. */
function land(box: Element, place: HTMLElement): void {
  const at = placeIn(box, place)
  if (at < 0 || at > 0.7) box.scrollTop += (at - 0.25) * heightOf(box)
  // Whoever uses a keyboard or a screen reader goes on from there. A link can have the focus anyway.
  if (!place.matches('a')) place.tabIndex = -1
  place.focus({ preventScroll: true })
  const color = 'color-mix(in oklab, var(--accent) 28%, transparent)'
  const mark = { background: color, boxShadow: `0 0 0 0.3em ${color}` }
  // Some places only have a name and no words of their own. They stand in a line, or alone above a heading.
  const line = place.parentElement
  const shown = [place, line, line?.nextElementSibling].find((one) => one?.textContent?.trim())
  shown?.animate([mark, { ...mark, offset: 0.6 }, {}], 2500)
}

/**
 * The number of a note leads to the note, as does every other link to a place in the same text. The back button then
 * leads to that number again, unless someone has read on from the note by then.
 */
export function useJumps(scroller: RefObject<HTMLElement | null>, id: string): void {
  const [way, setWay] = useState<{ from: HTMLElement; to: HTMLElement }>()
  useLayer(Boolean(way), () => {
    if (scroller.current && way) land(scroller.current, way.from)
    setWay(undefined)
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: another article has other places
  useEffect(() => {
    const box = scroller.current
    if (!box) return
    const onClick = (event: MouseEvent) => {
      const { target, ctrlKey, metaKey, shiftKey } = event
      const link = target instanceof Element && target.closest<HTMLElement>('[data-goal]')
      if (!link || ctrlKey || metaKey || shiftKey) return
      const name = CSS.escape(link.dataset.goal ?? '')
      const to = box.querySelector<HTMLElement>(`[data-place="${name}"]`)
      if (!to) return
      event.preventDefault()
      land(box, to)
      setWay((way) => {
        // The arrow of a note leads to the number again, and then there is no way left to go back.
        const isBack = isNear(box, link) || (way && isNear(box, way.from))
        return isBack ? undefined : { from: link, to }
      })
    }
    // The browser itself does this only for links with an address.
    const onKey = ({ key, target }: KeyboardEvent) => {
      if (key === 'Enter' && target instanceof HTMLElement && target.matches('a:not([href])'))
        target.click()
    }
    box.addEventListener('click', onClick)
    box.addEventListener('keydown', onKey)
    return () => {
      box.removeEventListener('click', onClick)
      box.removeEventListener('keydown', onKey)
      setWay(undefined)
    }
  }, [scroller, id])
  useEffect(() => {
    const box = scroller.current
    if (!way || !box) return
    const onScroll = () => {
      if (!isNear(box, way.to, 1)) setWay(undefined)
    }
    box.addEventListener('scroll', onScroll, { passive: true })
    return () => box.removeEventListener('scroll', onScroll)
  }, [way, scroller])
}
