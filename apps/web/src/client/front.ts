import { packFront, unpackFront } from '@flugpost/app/front'
import type { Client } from '@flugpost/core'
import { keptPhotos } from '../app/photos.ts'

const frontKey = 'flugpost:front'
const photosKey = 'flugpost:photos'

/** Another version of the app may expect something else in there. Its files have other names. */
const version = `${import.meta.url}\n`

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

/** A photo as text, not larger than the screen needs it. */
async function pack(
  address: string,
  load: (address: string) => Promise<Response>,
): Promise<string | undefined> {
  const picture = await createImageBitmap(await (await load(address)).blob())
  const scale = Math.min(1, (screen.width * devicePixelRatio) / picture.width, 1600 / picture.width)
  const canvas = new OffscreenCanvas(picture.width * scale, picture.height * scale)
  canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height)
  const small = await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 })
  if (small.size > largest) return
  return new Promise((done, fail) => {
    const reader = new FileReader()
    reader.onload = () => done(String(reader.result))
    reader.onerror = () => fail(reader.error)
    reader.readAsDataURL(small)
  })
}
