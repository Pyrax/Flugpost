import type { Article, Element, Node } from '@flugpost/core'
import { isIcon } from '@flugpost/core/content/nodes'
import { isMail } from '@flugpost/core/mail/privacy'
import { captionIn, isBlank, picturesIn } from './photo.ts'

/** Rows of a gallery, with two photos or one. Each comes with its link and its caption. */
export type Rows = Element[][]

/**
 * Which photos of an article may stand side by side: only those that the website itself shows as a gallery, or also
 * others that follow each other.
 */
export type Pairs = 'galleries' | 'all' | undefined

/**
 * Words for what has to stay large, because there is something to read in it, or because it goes on below. They are in
 * the languages of most outlets, and some hide at the end of longer ones.
 */
const drawn =
  /(?<!\p{L})(?:(?:manga|chart|graph|diagram|infographic|map|screen ?shot|illustration|drawing|sketch|slide|page|scan|bildschirmfoto|seite|carte|graphique|schéma|dessin|planche|mapa|gráfic[ao]|dibujo|viñeta|captura|página)(?:e?s|n)?(?!\p{L})|\p{L}*(?:comic|cartoon|webtoon|karte|grafik|diagramm|zeichnung|skizze))/iu

/** Drawings, charts and pictures of a screen are such files, and photos hardly ever. */
const isDrawing = (address: string) => /[.=](?:png|gif|svg|bmp)(?![a-z])/i.test(address)
const isPhotoFile = (address: string) => /[.=](?:jpe?g|heic)(?![a-z])/i.test(address)

/** With fewer words, a row of pictures may be a comic. */
const fewest = 10

/** An email is often one drawing, cut into slices. */
export const pairsFor = ({ id, title, feedTitle, words }: Article, isComic: boolean): Pairs =>
  isMail(id) || drawn.test(`${title} ${feedTitle}`)
    ? undefined
    : isComic || words < fewest
      ? 'galleries'
      : 'all'

/** How wide and how high a photo is, or twice NaN as long as nobody knows. */
export type Size = [width: number, height: number]
export const sizeOf = (photo: Element): Size => {
  const [{ width, height } = {}] = picturesIn([photo])
  return [Number(width), Number(height)]
}

/** What is much higher than wide goes on below, and what is much wider would only be a line at half its size. */
const isLong = ([width, height]: Size) => width / height < 0.5
const isFlat = ([width, height]: Size) => width / height > 2.4

/** Whether two photos of the same height are both large enough beside each other. What nobody knows is no obstacle. */
export function fit(one: Size, other: Size): boolean {
  const by = one[0] / one[1] / (other[0] / other[1])
  return ![one, other].some((size) => isLong(size) || isFlat(size)) && !(by > 3 || by < 1 / 3)
}

/** The photos of a block that holds nothing else, or undefined. */
function photosIn(node: Node): Element[] | undefined {
  if (isBlank(node)) return []
  if (typeof node === 'string') return undefined
  const { tag, children } = node
  if (tag === 'img') return isIcon(node) ? undefined : [node]
  if (!/^(?:p|a|figure|ul|li)$/.test(tag)) return undefined
  const all = children
    .filter((child) => tag !== 'figure' || Object(child).tag !== 'figcaption')
    .map(photosIn)
  if (all.includes(undefined)) return undefined
  const photos = all.flatMap((found) => found ?? [])
  // Around a single one, there may be its caption, its link or the name of its place.
  if (photos.length === 1 && !/^(?:ul|li)$/.test(tag)) return [node]
  // One link or caption for several of them stays around them.
  return /^(?:a|figure)$/.test(tag) ? undefined : photos
}

function mayBePair(photo: Element, isGallery: boolean): boolean {
  const [picture] = picturesIn([photo])
  const { src = '', alt = '', title = '' } = picture ?? {}
  const caption = captionIn(photo)
  const [name = ''] =
    src
      .split(/[?#]/)[0]
      ?.split(/\/|%2F/i)
      .slice(-1) ?? []
  const size = sizeOf(photo)
  const isPhoto = isGallery || isPhotoFile(src) || (size[0] > 0 && !isFlat(size))
  return (
    isPhoto &&
    !isDrawing(src) &&
    !isLong(size) &&
    !(size[0] < 200 && !isGallery) &&
    // Below half a picture, a longer one would have hardly more than a word in each line.
    caption.length <= 120 &&
    !drawn.test([name.replace(/[-_\d]|%20/g, ' '), alt, title, caption].join(' '))
  )
}

function rowsOf(photos: Element[]): Rows {
  const rows: Rows = []
  let last: Element | undefined
  for (const photo of photos) {
    if (last && fit(sizeOf(last), sizeOf(photo))) {
      rows.at(-1)?.push(photo)
      last = undefined
    } else {
      rows.push([photo])
      last = photo
    }
  }
  return rows
}

/**
 * Puts photos that follow each other into rows of two, with nothing but their captions between them. When in doubt,
 * everything stays as it is. `isGallery` says that these nodes are what a website has in the frame of a gallery.
 */
export function inRows(nodes: Node[], pairs: Pairs, isGallery = false): (Node | Rows)[] {
  if (!pairs) return nodes
  const blocks: (Node | Rows)[] = []
  let run: Node[] = []
  const end = () => {
    const photos = run.flatMap((node) => photosIn(node) ?? [])
    // A list of nothing but photos is a gallery, too.
    const isOne = isGallery || run.some((node) => Object(node).tag === 'ul')
    const isEnough = photos.length >= (isOne ? 2 : 4) && (isOne || pairs === 'all')
    const rows = isEnough && photos.every((photo) => mayBePair(photo, isOne)) ? rowsOf(photos) : []
    if (rows.some((row) => row.length > 1)) blocks.push(rows)
    else blocks.push(...run)
    run = []
  }
  for (const node of nodes) {
    if (photosIn(node)) run.push(node)
    else {
      end()
      blocks.push(node)
    }
  }
  end()
  return blocks
}
