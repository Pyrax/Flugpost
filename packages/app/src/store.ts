import { useSyncExternalStore } from 'react'

type AnyFunction = (...values: never[]) => unknown

interface Store<T> {
  get(): T
  /** A function gets the current value and returns the next one, so a store cannot hold functions. */
  set(next: Exclude<T, AnyFunction> | ((current: T) => T)): void
  use(): T
  subscribe(listener: () => void): () => void
}

/** A value that several components share. With a key it is kept on this device. */
export function store<T>(initial: T, key?: string): Store<T> {
  let value = initial
  if (key) {
    try {
      const saved = localStorage.getItem(`flugpost:${key}`)
      if (saved) value = JSON.parse(saved)
    } catch {
      // A private window may not have storage, and a test has none. The value then lasts until the window closes.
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
      const result = typeof next === 'function' ? (next as (current: T) => T)(value) : (next as T)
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
