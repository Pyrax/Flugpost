/** Where something is on the screen. */
export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

const name = (text: string) => text.replace(/[^\w-]/g, '_')

/** The photo of an article on the screen with this key. The one above an open article is its "hero". */
export const photoId = (key: number, article: string) => `photo-${key}-${name(article)}`
export const shipId = (key: number) => `ship-${key}`

export const wait = (ms: number) => new Promise<undefined>((resolve) => setTimeout(resolve, ms))

export const screen = {
  get width() {
    return SystemInfo.pixelWidth / SystemInfo.pixelRatio
  },
  get height() {
    return SystemInfo.pixelHeight / SystemInfo.pixelRatio
  },
}

/** Asks where an element is. The answer is empty when it does not exist or is not to be seen. */
export const rectOf = (id: string): Promise<Rect | undefined> =>
  Promise.race([
    new Promise<Rect | undefined>((resolve) => {
      lynx
        .createSelectorQuery()
        .select(`#${id}`)
        .invoke({
          method: 'boundingClientRect',
          success: ({ left, top, width, height }: Rect) =>
            resolve(
              width > 0 && height > 0 && top + height > 60 && top < screen.height - 40
                ? { left, top, width, height }
                : undefined,
            ),
          fail: () => resolve(undefined),
        })
        .exec()
    }),
    wait(400),
  ])

/** Moves something from its own place to another one, large enough to cover it. */
export function pathTo(own: Rect, other: Rect, fit: 'cover' | 'contain' = 'cover'): string {
  const pick = fit === 'cover' ? Math.max : Math.min
  const scale = pick(other.width / own.width, other.height / own.height)
  const x = other.left + other.width / 2 - own.left - own.width / 2
  const y = other.top + other.height / 2 - own.top - own.height / 2
  return `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${scale.toFixed(4)})`
}
