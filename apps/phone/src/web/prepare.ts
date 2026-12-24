import type { NormalTables } from '../../build/normal.ts'
import { EnglishDates } from './dates.ts'
import { Answer, Controller, HeaderList, Signal } from './fetch.ts'
import { languageName } from './languages.ts'
import { normalizer } from './normal.ts'
import { teach } from './patterns.ts'
import { Decoder, Encoder, fromBase64, toBase64 } from './text.ts'
import { Address, SearchParams } from './url.ts'

const scope = globalThis as unknown as Record<string, unknown>

/** Lists of characters, written in by the build. */
declare const __UNICODE__: Record<string, string>
declare const __NORMAL__: NormalTables

/** The build writes out what stands between slashes, so only a pattern made from text tells what the engine knows. */
const knowsUnicode = () => {
  try {
    return new RegExp(['\\p{L}', '[\\-]'].join('|'), 'u').test('ü')
  } catch {
    return false
  }
}

const zone = () =>
  (lynx.__globalProps as { timeZone?: string } | undefined)?.timeZone ?? 'Europe/London'

/** Adds methods that newer engines have, hidden from loops like the real ones. */
function addMethods(target: object, methods: Record<string, unknown>): void {
  for (const [name, value] of Object.entries(methods))
    if (!(name in target))
      Object.defineProperty(target, name, { value, writable: true, configurable: true })
}

function at<Item>(this: ArrayLike<Item>, index: number): Item | undefined {
  return this[index < 0 ? this.length + index : index]
}

type Test<Item> = (item: Item, index: number, list: Item[]) => unknown

/** Lynx runs JavaScript without a browser. This adds what the engine expects from one. */
export function prepare(): void {
  // Lynx has its own versions of some of these. The tests compare the ones here with a real browser's.
  if (scope.Intl === undefined)
    Object.assign(scope, {
      URL: Address,
      URLSearchParams: SearchParams,
      TextEncoder: Encoder,
      TextDecoder: Decoder,
      Headers: HeaderList,
      Response: Answer,
      AbortSignal: Signal,
      AbortController: Controller,
      btoa: toBase64,
      atob: fromBase64,
      queueMicrotask: (run: () => void) => void Promise.resolve().then(run),
      structuredClone: (value: unknown) => JSON.parse(JSON.stringify(value)),
      Intl: {
        DateTimeFormat: class extends EnglishDates {
          constructor(locale = 'en-GB', options = {}) {
            super(locale, options, zone())
          }
        },
        DisplayNames: class {
          of = languageName
        },
      },
    })

  if (!knowsUnicode()) scope.RegExp = teach(RegExp, __UNICODE__)

  addMethods(Array.prototype, {
    at,
    findLast<Item>(this: Item[], test: Test<Item>) {
      for (let index = this.length - 1; index >= 0; index--)
        if (test(this[index] as Item, index, this)) return this[index]
      return undefined
    },
    findLastIndex<Item>(this: Item[], test: Test<Item>) {
      for (let index = this.length - 1; index >= 0; index--)
        if (test(this[index] as Item, index, this)) return index
      return -1
    },
    toSorted<Item>(this: Item[], order?: (a: Item, b: Item) => number) {
      return this.slice().sort(order)
    },
    toReversed<Item>(this: Item[]) {
      return this.slice().reverse()
    },
    with<Item>(this: Item[], index: number, item: Item) {
      const copy = this.slice()
      copy[index < 0 ? copy.length + index : index] = item
      return copy
    },
  })
  addMethods(Uint8Array.prototype, { at })
  addMethods(String.prototype, {
    normalize: normalizer(__NORMAL__),
    at(this: string, index: number) {
      return this[index < 0 ? this.length + index : index]
    },
    replaceAll(this: string, search: string | RegExp, value: string) {
      if (typeof search !== 'string') return this.replace(search, value)
      return typeof value === 'function'
        ? this.replace(new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), value)
        : this.split(search).join(value)
    },
  })
  const hasOwn = Object.prototype.hasOwnProperty
  addMethods(Object, {
    hasOwn: (target: object, name: PropertyKey) => hasOwn.call(target, name),
  })
  addMethods(Promise, {
    withResolvers<Value>() {
      let resolve: (value: Value) => void = () => {}
      let reject: (reason: unknown) => void = () => {}
      const promise = new Promise<Value>((yes, no) => {
        resolve = yes
        reject = no
      })
      return { promise, resolve, reject }
    },
  })
  addMethods(Map, {
    groupBy<Key, Item>(items: Iterable<Item>, keyOf: (item: Item) => Key) {
      const groups = new Map<Key, Item[]>()
      for (const item of items) {
        const key = keyOf(item)
        const group = groups.get(key)
        if (group) group.push(item)
        else groups.set(key, [item])
      }
      return groups
    },
  })
}
