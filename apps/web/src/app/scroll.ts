/* The parts of a page that scroll, and the articles in them. Where someone was in them is in router.ts. */

const parts = {
  // The last ones are the pages of the settings. The first start is no place to come back to, and Home follows it.
  page: '#main .page, .home, .article > .pane-scroll:not(.reader)',
  list: '.list > .pane-scroll',
  reader: '.reader',
}
export type Part = keyof typeof parts

/** Home stays where it is behind other pages, and an article that fades away is over, see glide.ts. */
const isOpen = (box: HTMLElement) => box.checkVisibility() && !box.closest('.leaving')
export const boxOf = (part: Part, isMeant = isOpen) =>
  [...document.querySelectorAll<HTMLElement>(parts[part])].find(isMeant)
/** Which part it is, if any. */
export const partAt = (box: HTMLElement) =>
  isOpen(box) ? (Object.keys(parts) as Part[]).find((part) => box.matches(parts[part])) : undefined

/** Whether someone is at the top of a list or of Home, where new articles may come in by themselves. */
export const isAtTop = () => (boxOf('list') ?? boxOf('page'))?.scrollTop === 0
/** What the keys scroll. What someone has opened stands last, after the feeds and the list. */
export const pageBox = () =>
  [...document.querySelectorAll<HTMLElement>('#main :is(.home, .page, .pane-scroll)')].findLast(
    isOpen,
  )

/**
 * The rows of a list in the portions that are in sight. The others are not drawn yet, and the browser would have to lay
 * out all of them only to say where they are. Summaries has rows without portions, which count one by one.
 */
export function rowsInSight(box = boxOf('list')): HTMLElement[] {
  if (!box) return []
  const sight = box.getBoundingClientRect()
  return [...box.querySelectorAll<HTMLElement>('.rows, :not(.rows) > .row')]
    .filter((part) => {
      const { top, bottom } = part.getBoundingClientRect()
      return bottom > sight.top && top < sight.bottom
    })
    .flatMap((part) =>
      part.matches('.row') ? part : [...part.querySelectorAll<HTMLElement>('.row')],
    )
}

export const rowOf = (id = '', box = boxOf('list')) =>
  box?.querySelector<HTMLElement>(`:is(.row, .story)[data-id="${CSS.escape(id)}"]`)

const topOf = (element: Element) => element.getBoundingClientRect().top
/** How much of its upper end lies behind the buttons of an article, see reader-bar.css. */
export const coveredIn = (box: Element) =>
  Number.parseFloat(getComputedStyle(box).scrollPaddingTop) || 0

/** What a text or a page consists of. One that holds others comes before them. */
const piecesOf = (box: HTMLElement) => [
  ...box.querySelectorAll(
    '.prose > *, details[open] li, :is(.page, .feeds-body) :is(h2, .feed-row, tr), .row',
  ),
]
/** Where someone is reading. */
const eyesIn = (box: HTMLElement) => topOf(box) + box.clientHeight / 3

/** The line that someone is reading, for the way back to it once everything has another height. */
export function lineOf(box: HTMLElement, pieces = piecesOf(box)) {
  // Below the title there is nothing to hold yet.
  if (!box.scrollTop) return undefined
  const line = eyesIn(box)
  const at = pieces.findIndex((piece) => piece.getBoundingClientRect().bottom > line)
  const piece = pieces[at]
  if (!piece) return undefined
  const { top, height } = piece.getBoundingClientRect()
  // An anchor or a picture that did not load has no height.
  const share = Math.max(0, line - top) / Math.max(1, height)
  return { piece, height, at, share, below: Math.max(0, top - line) }
}

/** How far to scroll until the line is where it was. No way leads to what is gone, or is hidden on this side. */
export function wayTo(
  box: HTMLElement,
  piece: Element | undefined,
  line: { share: number; below: number },
): number | undefined {
  if (!piece?.getClientRects().length) return undefined
  const { top, height } = piece.getBoundingClientRect()
  return box.scrollTop + top + line.share * height - line.below - eyesIn(box)
}

/** Where someone was, to find it again when the page is made anew. */
export interface FirstRow {
  /** An article, and how far below the top of its list it was. */
  id?: string
  top: number
  /** The lines in what has no articles, for when the phone was turned since then. */
  lines?: { part: Part; width: number; at: number; share: number; below: number }[]
}

/**
 * The first article in sight of a list or of Home. Articles that were never drawn only guess their height, so after a
 * hundred of them the number alone leads somewhere else.
 */
function firstRow(box: HTMLElement): FirstRow | undefined {
  const start = topOf(box)
  const stories = box.querySelectorAll<HTMLElement>('.story[data-id]')
  // Home can show the same story twice, and only the first of them is found again.
  const below = [...stories, ...rowsInSight(box)].filter(
    (row) => topOf(row) >= start && rowOf(row.dataset.id, box) === row,
  )
  // After the page is loaded again, those that were read may be gone.
  const row =
    below.find((row) => row.dataset.read === 'false' && topOf(row) < start + box.clientHeight) ??
    below[0]
  // One that is taller than the list may fill it alone.
  return row && { id: row.dataset.id, top: topOf(row) - start }
}

/** Also behind the assistant, which covers the page of a phone. A link in it leads on from there. */
const isThere = (box: HTMLElement) => box.getClientRects().length > 0 && !box.closest('.leaving')

/** What someone sees now. A text hides its list on a phone, and that is still where it was `before`. */
export function whereNow(before: FirstRow | undefined): FirstRow | undefined {
  const [list, page, reader] = (['list', 'page', 'reader'] as const).map((part) => ({
    part,
    box: boxOf(part, isThere),
  }))
  const main = list?.box ?? page?.box
  const row = main ? firstRow(main) : before
  // At the start of the app, nothing is drawn yet.
  if (!main && !reader?.box) return before
  const lines = [reader, ...(row?.id ? [] : [list, page])].flatMap((it) => {
    const line = it?.box && lineOf(it.box)
    if (!it?.box || !line) return []
    const { at, share, below } = line
    return [{ part: it.part, width: it.box.clientWidth, at, share, below }]
  })
  return row || lines.length > 0 ? { top: 0, ...row, lines } : undefined
}

/** How far a part has to be scrolled to be at its old place. */
function goalOf(part: Part, box: HTMLElement, top: number, first: FirstRow | undefined): number {
  const row = first?.id && part !== 'reader' ? rowOf(first.id, box) : undefined
  if (row && first) return Math.max(0, box.scrollTop + topOf(row) - topOf(box) - first.top)
  const line = first?.lines?.find((line) => line.part === part)
  if (!line || line.width === box.clientWidth) return top
  return Math.max(0, wayTo(box, piecesOf(box)[line.at], line) ?? top)
}

/** Scrolls a part to its old place, and says whether it was there already. */
export function bringBack(part: Part, top: number, first: FirstRow | undefined): boolean {
  const box = boxOf(part)
  if (!box) return false
  const goal = goalOf(part, box, top, first)
  if (Math.abs(box.scrollTop - goal) < 2) return true
  box.scrollTop = goal
  return false
}
