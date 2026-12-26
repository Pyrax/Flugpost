import { sha256 } from '@flugpost/core/sha256'
import { valuesIn } from '../app/kept.ts'
import { fetchOut } from '../client/proxy.ts'

const values = valuesIn('flugpost-themes')

/** Pictures by their address on the web, with one on this device that a page can show. */
type Pictures = [address: string, here: string][]
type File = [address: string, bytes: ArrayBuffer]

const open = ([address, bytes]: File): Pictures[number] => {
  const type = `image/${address.split('.').at(-1)}`
  return [address, URL.createObjectURL(new Blob([bytes], { type }))]
}

/** Those that this device has downloaded before. */
export async function readPictures(addresses: string[]): Promise<Pictures> {
  const found = await Promise.all(
    addresses.map(async (address): Promise<Pictures> => {
      const bytes = await values<ArrayBuffer | undefined>('readonly', (all) => all.get(address))
      return bytes ? [open([address, bytes])] : []
    }),
  )
  return found.flat()
}

async function load(address: string): Promise<File> {
  const answer = await fetchOut(address, { signal: AbortSignal.timeout(60_000) })
  const bytes = await answer.arrayBuffer()
  const print = [...sha256(new Uint8Array(bytes))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
  // A network that wants a sign-in first answers with a page of its own.
  if (!address.includes(print.slice(0, 32))) throw new Error(`${address} is not what it should be.`)
  return [address, bytes]
}

async function keep(files: File[]): Promise<void> {
  for (const [address, bytes] of files) await values('readwrite', (all) => all.put(bytes, address))
}

/** Downloads all of them, or none. */
export async function loadPictures(addresses: string[]): Promise<Pictures> {
  const files = await Promise.all(addresses.map(load))
  // Where there is no room, the next start downloads them again.
  void keep(files).catch(() => {})
  return files.map(open)
}

/** Forgets what an older version of the app has downloaded. */
export async function forgetOthers(addresses: string[]): Promise<void> {
  for (const key of await values('readonly', (all) => all.getAllKeys()))
    if (!addresses.includes(String(key))) await values('readwrite', (all) => all.delete(key))
}
