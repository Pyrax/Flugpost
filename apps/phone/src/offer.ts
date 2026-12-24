import { store } from '@flugpost/app/store'

/** A server that wants to be connected, from the code that its settings show. The person still has to agree. */
export const serverOffer = store<{ url: string; token: string } | undefined>(undefined)

/** Reads "flugpost://connect?url=…&key=…". Any website can open such an address, so nothing happens by itself. */
export function offerServer(path: string): boolean {
  if (!path.startsWith('flugpost://connect')) return false
  const read = (name: string) => {
    try {
      const text = new RegExp(`[?&]${name}=([^&#]*)`).exec(path)?.[1] ?? ''
      return decodeURIComponent(text.replace(/\+/g, ' '))
    } catch {
      return '' // Such as "%", which is no text.
    }
  }
  const url = read('url')
  const token = read('key')
  if (/^https?:\/\//.test(url) && token) serverOffer.set({ url, token })
  return true
}
