/// <reference types="@lynx-js/rspeedy/client" />

/** The characters behind \p{…}, one list for each class. See build/unicode.ts. */
declare const __UNICODE__: Record<string, string>
/** What the cloud storages know this build by, see lynx.config.ts. */
declare const __CLOUDS__: import('@flugpost/core').Host['clouds']
/** Built for a browser, to look at the screens without a phone. */
declare const __WEB__: boolean

declare module '*.webp' {
  const address: string
  export default address
}
