/*
 * Unpacks a map beside the page. In the page itself, the globe and everything else would stand still for a moment.
 */

export interface Order {
  address: string
  width: number
}

/** The plain pixels of a map. WebKitGTK paints an ImageBitmap black as soon as the worker that made it has ended. */
export interface Pixels {
  data: Uint8ClampedArray<ArrayBuffer>
  width: number
}

/** Answers with nothing if the browser cannot do it here. */
addEventListener('message', async ({ data: { address, width } }: MessageEvent<Order>) => {
  try {
    const file = await (await fetch(address)).blob()
    const map = await createImageBitmap(file, { resizeWidth: width, resizeQuality: 'high' })
    const pen = new OffscreenCanvas(map.width, map.height).getContext('2d')
    pen?.drawImage(map, 0, 0)
    const data = pen?.getImageData(0, 0, map.width, map.height).data
    if (!data) return postMessage(undefined)
    postMessage({ data, width: map.width } satisfies Pixels, { transfer: [data.buffer] })
  } catch {
    postMessage(undefined)
  }
})
