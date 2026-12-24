import { useSyncExternalStore } from 'react'

/** Where values survive a restart: localStorage in a browser, the settings of the app on a phone. */
export interface Keep {
  read(key: string): string | null | undefined
  write(key: string, value: string): void
}

let keep: Keep = {
  read: (key) => localStorage.getItem(key),
  write: (key, value) => localStorage.setItem(key, value),
}

/** Must run before the first store with a key is made. */
export const setKeep = (next: Keep) => {
  keep = next
}

type AnyFunction = (...values: never[]) => unknown

export interface Store<T> {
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
      const saved = keep.read(`flugpost:${key}`)
      if (saved) value = JSON.parse(saved)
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
      const result = typeof next === 'function' ? (next as (current: T) => T)(value) : (next as T)
      if (Object.is(result, value)) return
      value = result
      if (key) {
        try {
          keep.write(`flugpost:${key}`, JSON.stringify(value))
        } catch {}
      }
      for (const listener of listeners) listener()
    },
    use: () => useSyncExternalStore(subscribe, () => value),
    subscribe,
  }
}
