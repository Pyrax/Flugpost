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

export function choose(next: Choice | undefined): void {
  if (next) localStorage.setItem(key, next)
  else localStorage.removeItem(key)
  if (next && !choice.get()) choice.set(next)
  // The address may still name the demo.
  else location.replace(location.pathname)
}
