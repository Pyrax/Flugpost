import { useSyncExternalStore } from 'react'

export interface Store<T> {
  get(): T
  set(next: T | ((current: T) => T)): void
  use(): T
  subscribe(listener: () => void): () => void
}

/** A value that several components share. With a key it is kept in this browser. */
export function store<T>(initial: T, key?: string): Store<T> {
  let value = initial
  if (key) {
    try {
      const saved = localStorage.getItem(`flugpost:${key}`)
      if (saved !== null) value = JSON.parse(saved)
    } catch {
      // A private window may not have storage. The value then lasts until the window closes.
    }
  }
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  return {
    get: () => value,
    set(next) {
      const result = typeof next === 'function' ? (next as (current: T) => T)(value) : next
      if (Object.is(result, value)) return
      value = result
      if (key) {
        try {
          localStorage.setItem(`flugpost:${key}`, JSON.stringify(value))
        } catch {}
      }
      for (const listener of listeners) listener()
    },
    use: () => useSyncExternalStore(subscribe, () => value),
    subscribe,
  }
}
