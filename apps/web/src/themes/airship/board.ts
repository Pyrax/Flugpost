import { hasBegun } from '../../app/glide.ts'
import { find, lose } from '../../app/lost.ts'
import { keptPhotos, photoFrom } from '../../app/photos.ts'

/** The size of the photo on the board, and how high one line of it is. */
export const width = 1280
export const height = 720
const line = 8
const lines = height / line

/** Times in milliseconds. The lines do not all go at once: the last one starts this much later than the first. */
const out = { spread: 200, each: 130 }
const into = { spread: 320, each: 180 }
/** How long a line stays black at least before the next photo comes in there. */
const beat = 130
/** The airship needs this long to come closer, and nobody should miss how the photo changes. */
const flight = 200
/** Whoever waits longer than this gets the empty board, and the photo when it does arrive. */
const patience = 8000

interface Shown {
  photo: string | null
  picture: HTMLCanvasElement
  /** It was not in the middle of a change. */
  isWhole: boolean
  place: string
  at: number
}
/** What was on the board when it left the screen. The next board takes over from there. */
let left: Shown | undefined
/** What each board showed last. Home keeps its board while another page is there. */
const kept = new WeakMap<HTMLCanvasElement, Shown>()
/** How each board on the screen looks now. In the Android app, a page fades over the other one, see glide.ts. */
const shown = new Map<HTMLCanvasElement, () => Shown | undefined>()
/** A photo that is there so soon while its page fades in needs no entrance. */
const soon = 250

/** A change from one photo to the next. The times count from its start, and what may never happen is infinite. */
interface Change {
  before?: HTMLCanvasElement
  after?: HTMLCanvasElement
  /** The old photo starts to go. */
  goes: number
  /** The board is black. */
  black: number
  /** The new photo starts to come. */
  comes: number
  /** There is no new photo, so the board goes back to its name. */
  ends: number
}

const never = Number.POSITIVE_INFINITY
const smooth = (value: number) => {
  const part = Math.min(1, Math.max(0, value))
  return part * part * (3 - 2 * part)
}

/** From the top to the bottom, every second line first, and a little uneven, like on an old television. */
const turns = Array.from(
  { length: lines },
  (_, at) => 0.6 * (at / lines) + 0.28 * (at % 2) + 0.12 * ((at * 0.618) % 1),
)

function paper(): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return [canvas, canvas.getContext('2d')]
}

/** The photo in the shape of the board. */
async function load(photo: string): Promise<HTMLCanvasElement> {
  const image = new Image()
  image.referrerPolicy = 'no-referrer'
  image.src = photoFrom(photo)
  await image.decode()
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight)
  const size = [image.naturalWidth * scale, image.naturalHeight * scale] as const
  const [canvas, context] = paper()
  context?.drawImage(image, (width - size[0]) / 2, (height - size[1]) / 2, ...size)
  return canvas
}

/** One moment of a change, line by line. */
function paint(context: CanvasRenderingContext2D, change: Change, time: number): void {
  const { before, after, goes, black, comes, ends } = change
  /** While nobody knows when the photo comes, a faint light runs over the black board. */
  const waits = Math.min(smooth((time - black - 120) / 500), 1 - smooth((time - ends) / 200))
  const light = (((time - black) / 2400) % 1) * (lines + 40) - 20
  const put = (source: HTMLCanvasElement, y: number, alpha: number) => {
    if (alpha <= 0) return
    context.globalAlpha = alpha
    context.drawImage(source, 0, y, width, line, 0, y, width, line)
  }
  const fill = (color: string, y: number, alpha: number, tall = line) => {
    if (alpha <= 0) return
    context.globalAlpha = alpha
    context.fillStyle = color
    context.fillRect(0, y, width, tall)
  }
  context.clearRect(0, 0, width, height)
  const isBlack = before && time < ends
  if (isBlack) fill('#000', 0, 1, height)
  for (const [at, turn] of turns.entries()) {
    const y = at * line
    const isThere = smooth((time - comes - turn * into.spread) / into.each)
    if (before) {
      const hasEnded = smooth((time - ends - turn * out.spread) / out.each)
      const isGone = smooth((time - goes - turn * out.spread) / out.each)
      if (!isBlack) fill('#000', y, 1 - hasEnded)
      put(before, y, Math.min(1 - isGone, 1 - hasEnded))
      const near = Math.exp(-(((at - light) / 7) ** 2))
      fill('#fff', y, waits * (1 - isThere) * (0.035 * (at % 2) + 0.07 * near))
    }
    if (after) put(after, y, isThere)
  }
  context.globalAlpha = 1
}

/**
 * Shows a photo on the board. The one before goes out line by line, the board is black for a moment, and the new one
 * comes in the same way. Returns the way to stop.
 */
export function showOnBoard(
  board: HTMLCanvasElement,
  glow: HTMLCanvasElement,
  photo: string | null,
  place: string,
): () => void {
  const context = board.getContext('2d')
  let start = performance.now()
  const isFading = 'glide' in document.documentElement.dataset
  const [lookAtOther] = shown.values()
  const last = lookAtOther?.() ?? (left && start - left.at < 300 ? left : kept.get(board))
  left = undefined
  const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches
  const isSame = last?.isWhole && last.photo === photo

  const goes = last && last.place !== place ? flight : 0
  const black = goes + out.spread + out.each
  const change: Change = { before: last?.picture, goes, black, comes: never, ends: never }
  /** What is on the board when nothing moves. */
  let whole: HTMLCanvasElement | undefined
  let painted: HTMLCanvasElement | undefined
  let frame = 0

  const show = () => {
    // On the way to another page, the photo changes only once the ship flies.
    if (!hasBegun) start = performance.now()
    const time = performance.now() - start
    const isComplete = isStill || time > change.comes + into.spread + into.each
    const isEmpty = !change.after && time > change.ends + out.spread + out.each
    if (change.after && isComplete) whole = change.after
    if (!context) return
    if (!whole && !isEmpty) frame = requestAnimationFrame(show)
    // Nothing moves before the old photo goes and once the new one is there.
    const picture = whole ?? (time < goes ? change.before : undefined)
    const isChanging = !picture && !isEmpty
    // A copy that flies follows it only as long as it has to, see flight.ts.
    board.toggleAttribute('data-changing', isChanging)
    if (picture && picture === painted) return
    painted = picture
    if (isChanging) paint(context, change, time)
    else {
      context.clearRect(0, 0, width, height)
      if (picture) context.drawImage(picture, 0, 0)
    }
    const around = glow.getContext('2d')
    around?.clearRect(0, 0, glow.width, glow.height)
    around?.drawImage(board, 4, 4, glow.width - 8, glow.height - 8)
  }

  let isOver = false
  const giveUp = () => {
    change.ends = Math.max(goes, performance.now() - start)
  }
  const late = setTimeout(giveUp, photo && !isSame ? patience : 0)
  if (isSame) {
    clearTimeout(late)
    whole = last.picture
  } else if (photo)
    load(photo)
      .then(
        (loaded) => {
          find(photo)
          if (isOver) return
          const time = hasBegun ? performance.now() - start : 0
          change.after = loaded
          // The app starts with this photo, so it hangs there already.
          if (!last && (keptPhotos.has(photo) || (isFading && time < soon))) whole = loaded
          change.comes =
            change.before && change.ends === never ? Math.max(time, goes + out.each + beat) : time
          cancelAnimationFrame(frame)
          show()
        },
        () => {
          giveUp()
          lose(photo)
        },
      )
      .finally(() => clearTimeout(late))
  if (last) show()

  const look = () => {
    if (!change.before && !change.after) return undefined
    const about = { photo, place, at: performance.now() }
    if (whole) return { ...about, picture: whole, isWhole: true }
    const [picture, copy] = paper()
    copy?.drawImage(board, 0, 0)
    return { ...about, picture, isWhole: false }
  }
  shown.set(board, look)

  return () => {
    isOver = true
    shown.delete(board)
    clearTimeout(late)
    cancelAnimationFrame(frame)
    const now = look()
    if (!now) return
    left = now
    kept.set(board, now)
  }
}
