import { t } from '@flugpost/app/language'
import { choices, useSettings } from '@flugpost/app/settings'
import { store } from '@flugpost/app/store'
import type { ArticleRow } from '@flugpost/core'
import { ALargeSmall } from 'lucide-react'
import { type ComponentType, useEffect, useRef } from 'react'
import { lineOf, wayTo } from '../app/scroll.ts'
import { Photo } from '../ui/index.tsx'

/*
 * What the keys and the themes need of an open article. The article itself is loaded right after the start, together
 * with everything that reads HTML and Markdown.
 */

export type Hero = ComponentType<{ article: ArticleRow }>

/** The plain photo above an article. Themes replace it with their own. */
export const PlainHero: Hero = ({ article }) => (
  <Photo src={article.imageUrl} eager className="hero hero-wide" />
)

/** The article someone wants to pass on, see SendTo.tsx. */
export const sendTo = store<string | undefined>(undefined)

/** The article whose note is being written. */
export const noteEditor = store<string | undefined>(undefined)

type Line = NonNullable<ReturnType<typeof lineOf>>

function goBackTo(box: HTMLElement, line: Line | undefined) {
  // The text may be another one by now, for example a translation.
  const top = line && wayTo(box, line.piece, line)
  if (top !== undefined) box.scrollTop = top
}

function isInSight(box: HTMLElement, piece: Element): boolean {
  const sight = box.getBoundingClientRect()
  const { top, bottom } = piece.getBoundingClientRect()
  return bottom > sight.top && top < sight.bottom
}

/** Whether the keyboard is open for a field in it. Only the apps know that, see shell.ts, which keeps it in sight. */
function isWriting(box: HTMLElement): boolean {
  const { activeElement: field, documentElement: root } = document
  if (!field?.matches('textarea, input:not([type="radio"], [type="checkbox"])')) return false
  const mayBeOpen = !root.dataset.shell || root.hasAttribute('data-keyboard')
  return mayBeOpen && box.contains(field) && isInSight(box, field)
}

/** Holds the line where it is, while the whole text gets another size. */
function holdLine() {
  const box = document.querySelector<HTMLElement>('.reader')
  const held = box && lineOf(box)
  if (!held) return
  const observer = new ResizeObserver(([entry]) => {
    if (entry?.target.getBoundingClientRect().height === held.height) return
    observer.disconnect()
    goBackTo(box, held)
  })
  observer.observe(held.piece)
  setTimeout(() => observer.disconnect(), 1000)
}

interface Place {
  box: HTMLElement
  width: number
  line?: Line
  /** Where the last turn has led, until someone goes on from there. */
  turnedTo?: number
}

/**
 * Brings the line back after a turn, and says whether there was one. A page that was turned behind another does it again
 * as soon as it is drawn, unless something else was more important there.
 */
function follow(place: Place | undefined, isDrawn = false): boolean {
  if (!place) return false
  const { clientWidth: width, scrollTop } = place.box
  // Behind another page there is no width, and the keyboard changes only the height.
  const isTurned = width > 0 && width !== place.width
  if (!isTurned && !(isDrawn && scrollTop === place.turnedTo)) return false
  place.width = width
  if (!isWriting(place.box)) goBackTo(place.box, place.line)
  place.turnedTo = place.box.scrollTop
  return isTurned
}

/**
 * The same when someone turns the phone. The page hears of it when the text has its new width already, so this always
 * knows the line. A browser holds it only where nothing else around the text changes. On Home it is a story, and a
 * change of `of` means that there may be another box. The function in the answer is for a page that comes back from
 * behind others: the phone may have been turned there, and nobody should see it move.
 */
export function useSameLine(
  find: () => HTMLElement | null | undefined,
  piecesOf?: (box: HTMLElement) => Element[],
  of?: unknown,
): () => boolean {
  const latest = useRef({ find, piecesOf })
  latest.current = { find, piecesOf }
  const known = useRef<Place>(undefined)
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    const box = latest.current.find()
    if (!box) return
    if (known.current?.box !== box) known.current = { box, width: box.clientWidth }
    const place = known.current
    let timer: ReturnType<typeof setTimeout> | undefined
    const remember = () => {
      timer = undefined
      const { scrollTop, clientWidth } = box
      if (clientWidth !== place.width) return
      // Where the new width has led is not the line that someone read. Whoever turns the phone back wants that one, unless
      // something else is there by now, such as another topic.
      const isSame = scrollTop && scrollTop === place.turnedTo
      if (isSame && (!place.line || isInSight(box, place.line.piece))) return
      place.line = lineOf(box, latest.current.piecesOf?.(box))
      place.turnedTo = undefined
    }
    // Also in the middle, because a page may still run on while the phone is turned.
    const onScroll = () => {
      timer ??= setTimeout(remember, 250)
    }
    // The first time is before anybody sees the page, and the rows have just got the height for its width.
    let isDrawn = true
    const observer = new ResizeObserver(() => {
      follow(place, isDrawn)
      isDrawn = false
      // A filter or a topic brings something else to the same place, and nothing scrolls.
      onScroll()
    })
    for (const part of [box, ...box.children]) observer.observe(part)
    // Someone may come back to the middle of it.
    onScroll()
    box.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      observer.disconnect()
      clearTimeout(timer)
      box.removeEventListener('scroll', onScroll)
    }
  }, [of])
  return () => follow(known.current)
}

/** Larger or smaller text, chosen while the article can be seen. */
export function useTextSize() {
  const { settings, set } = useSettings()
  const sizes = choices.textSize()
  const size = sizes.findIndex(([value]) => value === settings?.textSize)
  const resize = (step: 1 | -1) => {
    const [textSize] = sizes[size + step] ?? []
    if (!textSize || size < 0) return undefined
    return () => {
      holdLine()
      void set({ textSize })
    }
  }
  return {
    steps: t('Text size'),
    icon: <ALargeSmall />,
    value: sizes[size]?.[1] ?? '',
    less: resize(-1),
    more: resize(1),
  }
}
