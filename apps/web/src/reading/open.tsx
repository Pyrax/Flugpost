import { t } from '@flugpost/app/language'
import { choices, useSettings } from '@flugpost/app/settings'
import { store } from '@flugpost/app/store'
import type { ArticleRow } from '@flugpost/core'
import { ALargeSmall } from 'lucide-react'
import { type ComponentType, useEffect, useRef } from 'react'
import { Photo } from '../ui/index.tsx'

/*
 * What the keys and the themes need of an open article. The article itself is loaded right after the start, together
 * with everything that reads HTML and Markdown.
 */

export type Hero = ComponentType<{ article: ArticleRow }>

/** The plain photo above an article. Themes replace it with their own. */
export const PlainHero: Hero = ({ article }) => (
  <Photo src={article.imageUrl} eager className="hero" />
)

/** The article someone wants to pass on, see SendTo.tsx. */
export const sendTo = store<string | undefined>(undefined)

/** The article whose note is being written. */
export const noteEditor = store<string | undefined>(undefined)

type PartsOf = (box: HTMLElement) => Element[]
const paragraphs: PartsOf = (box) => [...box.querySelectorAll('.prose > *')]

/** The line that someone is reading, and the way back to it once the text looks different. */
function lineOf(box: HTMLElement | null | undefined, partsOf = paragraphs) {
  // Below the title there is nothing to hold yet.
  if (!box?.scrollTop) return undefined
  const lineIn = () => box.getBoundingClientRect().top + box.clientHeight / 3
  const line = lineIn()
  const text = partsOf(box).find((part) => part.getBoundingClientRect().bottom > line)
  if (!text) return undefined
  const { top, height } = text.getBoundingClientRect()
  // An anchor or a picture that did not load has no height.
  const share = Math.max(0, line - top) / Math.max(1, height)
  const below = Math.max(0, top - line)
  return {
    text,
    height,
    goBack() {
      // The text may be another one by now, for example a translation.
      if (!text.isConnected) return
      const now = text.getBoundingClientRect()
      box.scrollTop += now.top + share * now.height - below - lineIn()
    },
  }
}

/** Holds the line where it is, while the whole text gets another size. */
function holdLine() {
  const held = lineOf(document.querySelector<HTMLElement>('.reader'))
  if (!held) return
  const observer = new ResizeObserver(([entry]) => {
    if (entry?.target.getBoundingClientRect().height === held.height) return
    observer.disconnect()
    held.goBack()
  })
  observer.observe(held.text)
  setTimeout(() => observer.disconnect(), 1000)
}

interface Place {
  box: HTMLElement
  width: number
  line?: ReturnType<typeof lineOf>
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
  place.line?.goBack()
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
  partsOf?: PartsOf,
  of?: unknown,
): () => boolean {
  const latest = useRef({ find, partsOf })
  latest.current = { find, partsOf }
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
      // Where the new width has led is not the line that someone read. Whoever turns the phone back wants that one.
      const { scrollTop, clientWidth } = box
      if (clientWidth !== place.width || (scrollTop && scrollTop === place.turnedTo)) return
      place.line = lineOf(box, latest.current.partsOf)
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
    })
    observer.observe(box)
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
