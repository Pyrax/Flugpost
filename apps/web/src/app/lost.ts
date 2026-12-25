import { refreshing } from '@flugpost/app/lists'
import { store } from '@flugpost/app/store'
import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { photoFrom } from './photos.ts'
import { wait } from './wait.ts'

/*
 * Many phones believe to be online in a tunnel, so nothing tells when it is over. Therefore pictures that could not be
 * loaded are tried again out of sight. Once one of them is there, the others may load in their places again.
 */

interface Loss {
  since: number
  /** When it was tried last. */
  last: number
}
/** Pictures that could not be loaded, the newest first. They take no room, so nothing moves up twice. */
const lost = store<ReadonlyMap<string, Loss>>(new Map())
/** Those that failed while others came, and since when. They may not exist, so each has to come by a try of its own. */
const missing = new Map<string, number>()

const soon = 5000
/** How many are tried at once. */
const most = 12
let lookedAt = 0
/** When some came back, and when something else told that the network may be there. */
let backAt = 0
let signAt = 0
let timer: ReturnType<typeof setTimeout> | undefined

/** Whether others came a moment ago. Then the network is hardly to blame for what fails. */
const isBack = () => Date.now() - backAt < soon

/**
 * A tunnel ends after a while, but some pictures do not exist at all. So each wait is longer than the one before, also
 * where others come all the time and nothing was ever lost in a tunnel.
 */
function dueAt(address: string, { since, last }: Loss): number {
  const isLikely = signAt > last && !missing.has(address)
  const longest = isLikely ? Math.max(30_000, (last - since) / 20) : 86_400_000
  return last + Math.min(longest, Math.max(soon, (last - since) / 2))
}

function plan(): void {
  clearTimeout(timer)
  // One round at a time. And nobody needs a picture while the app is not on the screen.
  if (tries.length > 0 || document.hidden || lost.get().size === 0) return
  const next = Math.min(...[...lost.get()].map((it) => dueAt(...it)))
  timer = setTimeout(look, Math.max(next, lookedAt + soon) - Date.now())
}

interface Try {
  address: string
  image: HTMLImageElement
  end?: 'here' | 'failed'
}
let tries: Try[] = []

function begin(address: string): Try {
  const image = new Image()
  const mine: Try = { address, image }
  image.onload = () => {
    mine.end = 'here'
  }
  image.onerror = () => {
    mine.end = 'failed'
  }
  image.referrerPolicy = 'no-referrer'
  image.src = photoFrom(address)
  return mine
}

/** On a slow line, the size is known long before the rest. */
const isHere = ({ end, image }: Try) => end === 'here' || image.naturalWidth > 0
const hasFailed = ({ end }: Try) => end === 'failed'

function stop(): void {
  for (const { image } of tries) image.src = ''
  tries = []
}

async function look(): Promise<void> {
  const start = Date.now()
  lookedAt = start
  // Photos that were lost together are tried together.
  const due = [...lost.get()].filter((it) => dueAt(...it) <= start + soon / 2).slice(0, most)
  for (const [, loss] of due) loss.last = start
  const round = due.map(([address]) => begin(address))
  tries = round
  while (Date.now() < start + 20_000 && !round.some(isHere) && !round.every(hasFailed)) {
    await wait(250)
    if (tries !== round) return
  }
  const hasCome = round.some(isHere)
  if (hasCome) {
    // Those that do not exist tell so in a moment, and need no room then.
    if (round.some(({ end }) => !end)) await wait(1000)
    if (tries !== round) return
    backAt = Date.now()
  }
  if (isBack()) for (const { address } of round.filter(hasFailed)) lose(address)
  if (hasCome) {
    giveBack(round)
    // What is only half here goes on in its place, without another request. The rest waits until someone comes near it.
    await wait(1000)
    if (tries !== round) return
  }
  stop()
  plan()
}

/** The others get their places again. But a few that failed in earlier rounds may not exist, so they are tried first. */
function giveBack(round: Try[]): void {
  const tried = new Set(round.map(({ address }) => address))
  const came = new Set(round.filter(isHere).map(({ address }) => address))
  const unsure = [...lost.get()].filter(
    ([address, { since, last }]) => last > since && !tried.has(address) && !missing.has(address),
  )
  const again = new Set<string>()
  if (unsure.length <= most)
    for (const [address, loss] of unsure) {
      again.add(address)
      Object.assign(loss, { since: backAt, last: backAt - soon })
      lookedAt = 0
    }
  show((address) => !came.has(address) && (missing.has(address) || again.has(address)))
}

/**
 * Shows all of them in their places again, except for those that stay away. Not every browser holds the line that
 * someone reads when something above it grows, such as Safari before version 27.
 */
function show(staysAway: (address: string) => boolean): void {
  const canHold = CSS.supports('overflow-anchor: auto')
  const line = canHold ? null : document.elementFromPoint(innerWidth / 2, innerHeight / 3)
  const box = line?.closest('.home, .page, .pane-scroll')
  const top = line?.getBoundingClientRect().top ?? 0
  flushSync(() => lost.set((all) => new Map([...all].filter(([address]) => staysAway(address)))))
  if (line && box?.scrollTop) box.scrollTop += line.getBoundingClientRect().top - top
}

/** Remembers a picture that could not be loaded, for another try. */
export function lose(address: string): void {
  const now = Date.now()
  if (isBack() && !missing.has(address)) missing.set(address, now)
  const loss = { since: missing.get(address) ?? now, last: now }
  lost.set((all) => new Map([[address, loss], ...[...all].filter(([other]) => other !== address)]))
  plan()
}

/** Something tells that the network may be back, so the next try comes sooner. */
function hasSign(): void {
  signAt = Date.now()
  plan()
}
document.addEventListener('visibilitychange', hasSign)
refreshing.subscribe(hasSign)

/** A picture has come to its place. */
export function find(address: string): void {
  missing.delete(address)
  hasSign()
}

addEventListener('online', () => {
  stop()
  show((address) => missing.has(address))
  plan()
})

/** Whether a picture could not be loaded. It is false again as soon as it is worth another try. */
export const useLost = (address: string | null | undefined): boolean =>
  useSyncExternalStore(lost.subscribe, () => (address ? lost.get().has(address) : false))
