import { photoFrom } from '../../app/photos.ts'

/** So few points become soft by themselves when they grow. style.css knows where the photo lies on them. */
const [width, height] = [32, 40]
const [left, top, wide, high] = [1, 4, 30, 14]

/**
 * Draws the light that a photo throws on the hall: a little around the screen, and more in the floor below. It is a color
 * and no picture, and texts stand on it. So it only makes a dark hall brighter up to a point, and a pale one never dark.
 * Returns the way to stop.
 */
export function shine(
  canvas: HTMLCanvasElement,
  photo: string | null,
  isDark: boolean,
): () => void {
  const name = `${isDark ? 'dark' : 'light'} ${photo}`
  // Home is there again after an article, and its light never went out.
  if (photo && canvas.dataset.lit === name) return () => {}
  canvas.width = width
  canvas.height = height
  delete canvas.dataset.lit
  if (!photo) return () => {}
  let isOver = false
  const draw = async () => {
    const image = new Image()
    image.referrerPolicy = 'no-referrer'
    image.src = photoFrom(photo)
    await image.decode()
    const small = document.createElement('canvas')
    small.width = 128
    small.height = 72
    const steps = small.getContext('2d')
    const context = canvas.getContext('2d')
    if (isOver || !steps || !context) return
    // The part of the photo that the screen shows.
    const scale = Math.min(image.naturalWidth / 16, image.naturalHeight / 9)
    const [w, h] = [16 * scale, 9 * scale]
    const part = [(image.naturalWidth - w) / 2, (image.naturalHeight - h) / 2, w, h] as const
    // A large photo is made small in steps, or a few of its points would stand for all of them.
    steps.drawImage(image, ...part, 0, 0, 128, 72)
    steps.drawImage(small, 0, 0, 128, 72, 0, 0, 40, 24)
    steps.drawImage(small, 0, 0, 40, 24, 0, 0, 10, 6)
    steps.globalCompositeOperation = isDark ? 'darken' : 'lighten'
    steps.fillStyle = isDark ? '#808080' : '#d2d9d6'
    steps.fillRect(0, 0, 10, 6)
    context.drawImage(small, 0, 0, 10, 6, left, top, wide, high)
    context.setTransform(1, 0, 0, -1, 0, 2 * (top + high))
    context.drawImage(small, 0, 0, 10, 6, left, top, wide, high)
    context.resetTransform()
    // It ends before the edge, and there is less of it right below the screen, where the headline begins.
    context.globalCompositeOperation = 'destination-in'
    const fade = (x: number, y: number, ...stops: [place: number, alpha: number][]) => {
      context.fillStyle = context.createLinearGradient(0, 0, x, y)
      for (const [place, alpha] of stops)
        context.fillStyle.addColorStop(place, `rgb(0 0 0 / ${alpha})`)
      context.fillRect(0, 0, width, height)
    }
    fade(0, height, [0.1, 0], [0.3, 0.8], [0.46, 0.4], [0.62, 1], [0.8, 0])
    fade(width, 0, [0.03, 0], [0.42, 1], [0.58, 1], [0.97, 0])
    canvas.dataset.lit = name
  }
  // Without the photo there is no light. Whether it is worth another try, says lost.ts.
  draw().catch(() => {})
  return () => {
    isOver = true
  }
}
