/** Photos that this device has kept, by their address. They are there at once, also without a connection. */
export const keptPhotos = new Map<string, string>()

/** Where a photo comes from: this device or the website. */
export const photoFrom = (address: string) => keptPhotos.get(address) ?? address
