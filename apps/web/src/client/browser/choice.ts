import { store } from '@flugpost/app/store'

/** What someone wants from the hosted page: a look around among invented news, or Flugpost with their own. */
export type Choice = 'demo' | 'own'

const key = 'flugpost-choice'

function read(): Choice | undefined {
  const address = new URLSearchParams(location.search)
  // Such a link shows the demo to everyone, and changes nothing for those who use the page.
  if (['demo', 'theme', 'empty'].some((name) => address.has(name))) return 'demo'
  const kept = localStorage.getItem(key)
  return kept === 'demo' || kept === 'own' ? kept : undefined
}

export const choice = store(read())

function forget(kept: Storage): void {
  for (const name of Object.keys(kept)) if (name.startsWith('flugpost')) kept.removeItem(name)
}

// The last page of this tab showed something that is gone, for example since another tab has deleted everything.
if (!choice.get()) forget(sessionStorage)

/** Also while they look at the demo. */
export const hasOwn = () => localStorage.getItem(key) === 'own'

export function choose(next: Choice | undefined): void {
  if (next) localStorage.setItem(key, next)
  else localStorage.removeItem(key)
  if (next && !choice.get()) choice.set(next)
  // The address may still name the demo.
  else location.replace(location.pathname)
}

const leavingKey = 'flugpost-leaving'

/** Set until everything that someone wanted to delete is gone, also when the page is closed before that. */
export const isLeaving = store(localStorage.getItem(leavingKey) !== null)

function forgetKept(): void {
  forget(localStorage)
  forget(sessionStorage)
}

export function leave(): void {
  forgetKept()
  localStorage.setItem(leavingKey, 'yes')
}

export function finishLeaving(): void {
  // Each page keeps at its end how far it was scrolled.
  forgetKept()
  isLeaving.set(false)
}

/** Whether the page waits for another tab that has the files. */
export const isBlocked = store(false)
export const asleep =
  'Flugpost is open in another tab that is asleep. Go to that tab once, or close it.'
