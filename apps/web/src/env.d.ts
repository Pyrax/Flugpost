/// <reference types="vite/client" />

/** What the cloud storages know this build by, see vite.config.ts. */
declare const __CLOUDS__: import('@flugpost/core').Host['clouds']

/** Every build of the app has another one, see vite.config.ts. */
declare const __BUILD__: string

/** When the page without a server was built, so that its tabs know which of them is newer. */
declare const __BUILT__: number
