import { store } from '@flugpost/app/store'
import { useSyncExternalStore } from 'react'
import { photoFrom } from './photos.ts'
import { wait } from './wait.ts'

/** Pictures that could not be loaded, and the next one to try first. They take no room, so nothing moves up twice. */
const lost = store<ReadonlySet<string>>(new Set())
/** All that were lost at least once since the connection came back. */
const met = new Set<string>()

const soon = 5000
/** How long the next try waits. It grows, because a tunnel ends after a while, but some pictures do not exist at all. */
let rest = soon
let nextAt = Number.POSITIVE_INFINITY
/** When a picture was tried last, or failed in its place. */
let lastAt = 0
let timer: ReturnType<typeof setTimeout> | undefined

function plan(): void {
  clearTimeout(timer)
  if (lost.get().size === 0) nextAt = Number.POSITIVE_INFINITY
  // Nobody needs a picture while the app is not on the screen.
  else if (!document.hidden) timer = setTimeout(look, Math.min(nextAt - Date.now(), 86_400_000))
}

/** Loads a picture out of sight, or fails. One that says nothing for long would only keep the others waiting. */
async function load(address: string): Promise<void> {
  const image = new Image()
  const loading = new Promise<boolean>((done) => {
    image.onload = () => done(true)
    image.onerror = () => done(false)
  })
  image.referrerPolicy = 'no-referrer'
  image.src = photoFrom(address)
  if (await Promise.race([loading, wait(20_000)])) return
  image.src = ''
  throw new Error(address)
}

/** Tries a few of them. Once one is there, the others may load in their places again, when somebody comes near them. */
async function look(): Promise<void> {
  lastAt = Date.now()
  nextAt = lastAt + rest
  rest *= 1.5
  const failed = new Set<string>()
  const tries = [...lost.get()].slice(0, 3).map((address) =>
    load(address).catch((error) => {
      failed.add(address)
      throw error
    }),
  )
  const isBack = await Promise.any(tries).then(
    () => true,
    () => false,
  )
  lost.set((now) => {
    // What fails while another one loads is probably missing on its website.
    const later = [...now].filter((address) => failed.has(address))
    return new Set(
      isBack ? later : [...now].filter((address) => !failed.has(address)).concat(later),
    )
  })
  plan()
}

/**
 * Many phones believe to be online in a tunnel, so nothing tells when it is over. But the next try need not wait when
 * another picture has just arrived, or when someone comes back to the app.
 */
export function mayBeBack(): void {
  if (Date.now() - lastAt > 30_000) nextAt = Date.now()
  plan()
}
document.addEventListener('visibilitychange', mayBeBack)
addEventListener('online', () => {
  met.clear()
  rest = soon
  nextAt = Date.now()
  plan()
})

/** Remembers a picture that could not be loaded, for another try. */
export function lose(address: string): void {
  if (!met.has(address)) rest = soon
  met.add(address)
  lost.set((now) => new Set([address, ...now]))
  lastAt = Date.now()
  nextAt = Math.min(nextAt, lastAt + rest)
  plan()
}

/** Whether a picture could not be loaded. It is false again as soon as it is worth another try. */
export const useLost = (address: string | null | undefined): boolean =>
  useSyncExternalStore(lost.subscribe, () => (address ? lost.get().has(address) : false))
