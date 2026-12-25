import { packFront, unpackFront } from '@flugpost/app/front'
import type { Client } from '@flugpost/core'
import { asData, keptPhotos } from '../app/photos.ts'

const frontKey = 'flugpost:front'
const photosKey = 'flugpost:photos'

/** Another version of the app may expect something else in there. */
const version = `${__BUILD__}\n`

/** Shows what Home showed last, before the engine is there. Tells whether there was something. */
export function openFront(): boolean {
  try {
    const front = localStorage.getItem(frontKey)
    if (!front?.startsWith(version)) return false
    for (const [address, photo] of Object.entries(readPhotos()))
      if (photo) keptPhotos.set(address, photo)
    unpackFront(front.slice(version.length))
    return true
  } catch {
    closeFront()
    return false
  }
}

export const closeFront = () => localStorage.removeItem(frontKey)

const readPhotos = () =>
  JSON.parse(localStorage.getItem(photosKey) ?? '{}') as Record<string, string>

/** Saves what the next start shows first. `load` gets a photo from its website. */
export async function keepFront(
  client: Client,
  load: (address: string) => Promise<Response>,
): Promise<void> {
  const { text, photos } = await packFront(client)
  if (!text) return closeFront()
  localStorage.setItem(frontKey, version + text)
  const old = readPhotos()
  if (photos.length > 0 && photos.every((address) => address in old)) return
  const kept: Record<string, string> = {}
  // One that cannot be kept stays empty, so that nobody asks for it every minute.
  for (const address of photos)
    kept[address] = old[address] || (await pack(address, load).catch(() => undefined)) || ''
  localStorage.setItem(photosKey, JSON.stringify(kept))
}

const largest = 400_000
/** In pixels. What is larger is most likely a photo. */
const large = 300_000

const writesWebp = async () =>
  (await new OffscreenCanvas(1, 1).convertToBlob({ type: 'image/webp' })).type === 'image/webp'

/** A photo as text, not larger than the screen needs it. */
async function pack(
  address: string,
  load: (address: string) => Promise<Response>,
): Promise<string | undefined> {
  const picture = await createImageBitmap(await (await load(address)).blob())
  const scale = Math.min(1, (screen.width * devicePixelRatio) / picture.width, 1600 / picture.width)
  const canvas = new OffscreenCanvas(picture.width * scale, picture.height * scale)
  const context = canvas.getContext('2d')
  context?.drawImage(picture, 0, 0, canvas.width, canvas.height)
  const write = (type: string) => canvas.convertToBlob({ type, quality: 0.8 })
  // WebKit cannot write WebP and hands over a PNG. For a photo, that stops the window for a third of a second and is
  // too large in the end.
  if (canvas.width * canvas.height <= large || (await writesWebp())) {
    const small = await write('image/webp')
    if (small.size <= largest) return asData(small)
  }
  if (context) {
    // JPEG would turn a clear ground black.
    context.globalCompositeOperation = 'destination-over'
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
  }
  const small = await write('image/jpeg')
  if (small.size > largest) return
  return asData(small)
}
