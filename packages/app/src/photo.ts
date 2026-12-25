import { countWords, type Element, type Node, toText } from '@flugpost/core'
import { showsMore } from '@flugpost/core/content/whole'

/** What different sizes of one picture have in common: the file name without its size and ending. */
const pictureName = (url: string) => {
  const path = url.split(/[?#]/)[0] ?? url
  // Substack writes the address of a picture into another one. A very long name would keep the last pattern busy.
  const name = (path.split(/\/|%2F/i).at(-1) ?? '')
    .slice(-300)
    .replace(/\.\w{3,4}$/, '')
    .replace(/([-_@](\d{2,4}x\d{2,4}|\d{2,4}[wpx]?|\dx|scaled|large|medium|small|thumb))+$/i, '')
  return name.length > 5 ? name : path
}

const pictureIn = (nodes: Node[]): Element | undefined => {
  for (const node of nodes) {
    if (typeof node === 'string') continue
    const picture = node.tag === 'img' ? node : pictureIn(node.children)
    if (picture) return picture
  }
  return undefined
}

/**
 * An article that is nothing but a picture, such as a comic. There it stands as a whole, and the start of it is not
 * shown above the title. The second joke of xkcd is in the title of the picture, which no finger can reach.
 */
export function comicOf(nodes: Node[]): Node[] | undefined {
  const picture = nodes.length < 4 && !toText(nodes) ? pictureIn(nodes) : undefined
  const { title = '' } = picture ?? {}
  return picture && (countWords(title) > 3 ? [...nodes, { tag: 'p', children: [title] }] : nodes)
}

/** So small, it is there for lists. Then the photo above the title is a larger one, from the website of the article. */
const isThumbnail = ({ width }: Element) => Number(width) >= 100 && Number(width) < 200

const isBlank = (node: Node) => (typeof node === 'string' ? !node.trim() : node.tag === 'br')

/** Many articles start with the photo that is already shown above the title. The words beside it stay. */
export function withoutImage(nodes: Node[], url: string): Node[] {
  const name = pictureName(url)
  let isIt = (image: Element) => pictureName(image.src ?? '') === name
  const isSame = (node: Node | undefined, isFramed = false): boolean =>
    typeof node === 'object' &&
    ((node.tag === 'img' && Boolean(node.src) && isIt(node)) ||
      (node.tag === 'figure' && isAlone(node.children, true)) ||
      (node.tag === 'a' && isAlone(node.children, isFramed)))
  /** The photo, and at most its caption. In a gallery, the next photo stands beside it. */
  const isAlone = (children: Node[], isFramed: boolean) => {
    const photo = children.find((child) => typeof child === 'object')
    const [words, more] = children.filter((child) => child !== photo && !isBlank(child))
    return isSame(photo, isFramed) && !more && (!words || (isFramed && !showsMore(words)))
  }
  const photoIn = (node: Node) =>
    typeof node === 'object' && node.tag === 'p'
      ? node.children.find((child) => typeof child === 'object')
      : node
  let at = nodes.slice(0, 3).findIndex((node) => isSame(photoIn(node)))
  if (at < 0) {
    isIt = isThumbnail
    at = nodes.slice(0, 1).findIndex((node) => isSame(photoIn(node)))
  }
  const block = nodes[at]
  if (typeof block !== 'object') return nodes
  const words = block.children.filter((child) => child !== photoIn(block))
  const start = block.tag === 'p' ? words.findIndex((child) => !isBlank(child)) : -1
  return nodes.toSpliced(at, 1, ...(start < 0 ? [] : [{ ...block, children: words.slice(start) }]))
}
