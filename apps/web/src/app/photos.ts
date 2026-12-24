/** Photos that this device has kept, by their address. They are there at once, also without a connection. */
export const keptPhotos = new Map<string, string>()

/** Where a photo comes from: this device or the website. */
export const photoFrom = (address: string) => keptPhotos.get(address) ?? address

/** A file as an address that holds all of it. */
export const asData = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
