import { normalTables } from '../build/normal.ts'
import { unicode } from '../build/unicode.ts'
import { prepare } from '../src/web/prepare.ts'

/**
 * Takes away what the JavaScript engine of Lynx does not have, and then loads the replacements of the app. The tests of
 * packages/core run a second time on top of this, because an emulator with prepared articles did not show what is
 * missing. The names come from the engine of Lynx 4.3 on Android: those that Node has and that it does not list.
 */
const missing: Record<string, string[]> = {
  Object: ['hasOwn', 'groupBy'],
  Array: ['fromAsync'],
  Map: ['groupBy'],
  Promise: ['withResolvers', 'try'],
  Error: ['isError'],
  RegExp: ['escape'],
  Uint8Array: ['fromBase64', 'fromHex'],
  Symbol: ['dispose', 'asyncDispose'],
}
const missingMethods: Record<string, string[]> = {
  String: ['at', 'isWellFormed', 'normalize', 'replaceAll', 'toWellFormed'],
  Array: ['at', 'findLast', 'findLastIndex', 'toReversed', 'toSorted', 'toSpliced', 'with'],
  Set: [
    'intersection',
    'union',
    'difference',
    'symmetricDifference',
    'isSubsetOf',
    'isSupersetOf',
    'isDisjointFrom',
  ],
  Uint8Array: ['toBase64', 'toHex'],
  ArrayBuffer: ['resize', 'transfer', 'transferToFixedLength'],
}
const missingInNumbers = ['at', 'toReversed', 'toSorted', 'with']
const missingGlobals = ['Intl', 'Iterator', 'Atomics', 'structuredClone', 'btoa', 'atob']

// The build writes these in, with a complete engine.
Object.assign(globalThis, {
  __UNICODE__: unicode(),
  __NORMAL__: normalTables(),
  lynx: { __globalProps: { timeZone: 'Europe/Berlin' } },
})

const scope = globalThis as unknown as Record<string, { prototype: object }>
const remove = (target: object | undefined, names: string[]) => {
  for (const name of names) if (target) Reflect.deleteProperty(target, name)
}

const iterator = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())) as object
remove(
  iterator,
  Object.getOwnPropertyNames(iterator).filter((name) => name !== 'constructor'),
)
for (const [name, names] of Object.entries(missing)) remove(scope[name], names)
for (const [name, names] of Object.entries(missingMethods)) remove(scope[name]?.prototype, names)
remove(Object.getPrototypeOf(Uint8Array.prototype) as object, missingInNumbers)
remove(globalThis, missingGlobals)

prepare()
// Not for the app, which never makes such an answer, but for the made-up services of the tests.
Object.assign(Response, {
  json: (value: unknown, init?: ResponseInit) => new Response(JSON.stringify(value), init),
})
