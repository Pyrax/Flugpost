import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import tailwind from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { registrationsFrom } from '../../packages/core/src/clouds/registrations.ts'
import { leaveOut, publish } from './pictures.ts'

const server = process.env.FLUGPOST_SERVER ?? 'http://localhost:4400'

/**
 * Pictures and media of articles may come from anywhere, scripts only from here. The policy is part of the page,
 * so it holds on every server and in the apps. There, commands use the addresses that start with ipc, and pictures that
 * the app keeps on the device those that start with blob.
 */
const policy = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  'img-src * data: blob:',
  'media-src * data: blob:',
  "font-src 'self' data:",
  "connect-src 'self' ipc: http://ipc.localhost data: blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ')

const contentPolicy = (): Plugin => ({
  name: 'content-policy',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
      injectTo: 'head-prepend',
    },
  ],
})

/** The letters that Western Europe can do without, as the packages of the fonts name them in other places. */
const latinExt =
  'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF'

/**
 * The packages of the fonts bring an older format along, which no browser that runs this app ever asks for. And they do
 * not say what the files with rare letters are for, so that every browser would load them on the first visit.
 */
const letters = (): Plugin => ({
  name: 'letters',
  enforce: 'pre',
  transform: (code, id) =>
    id.includes('@fontsource/')
      ? code
          .replace(/,\s*url\([^)]+\.woff\)\s*format\('woff'\)/g, '')
          .replace(/}\s*$/, id.includes('/latin-ext-') ? `  unicode-range: ${latinExt};\n}` : '}')
      : undefined,
})

const pageText =
  'Flugpost is an open-source feed reader in your browser. No account and no server. Look around with invented news, or read your own.'
const pageTags = {
  'og:title': 'Flugpost, your news by airmail',
  'og:description': pageText,
  'og:type': 'website',
  'og:image': 'https://raw.githubusercontent.com/Pyrax/Flugpost/main/docs/pictures/themes.webp',
}

const schemas = fileURLToPath(new URL('../../schemas/', import.meta.url))

/**
 * The page without a server as a website of its own. It says what it is, and names all files of the app, so that a
 * browser can keep them for opening it without a connection. Pictures come when someone looks at them. Beside it are
 * the JSON Schemas, for editors and scripts.
 */
const page = (): Plugin => ({
  name: 'page',
  apply: (_, { mode }) => mode === 'demo',
  transformIndexHtml: {
    order: 'post',
    handler: (html) => ({
      html: html.replace(/(<meta name="description" content=")[^"]*/, `$1${pageText}`),
      tags: Object.entries(pageTags).map(([property, content]) => ({
        tag: 'meta',
        attrs: { property, content },
        injectTo: 'head' as const,
      })),
    }),
  },
  generateBundle: {
    // Vite first takes out the scripts that only stood for a stylesheet.
    order: 'post',
    handler(_, bundle) {
      const files = Object.values(bundle)
      // Whoever reads their own news never needs the invented ones.
      const isDemo = (names: string[]) => names.some((name) => name.includes('/client/demo/'))
      const needed = files.filter((file) =>
        file.type === 'chunk' ? !isDemo(file.moduleIds) : /\.(css|wasm|js)$/.test(file.fileName),
      )
      const source = JSON.stringify(needed.map(({ fileName }) => `./${fileName}`))
      this.emitFile({ type: 'asset', fileName: 'files.json', source })
      for (const name of readdirSync(schemas))
        this.emitFile({
          type: 'asset',
          fileName: `schemas/${name}`,
          source: readFileSync(schemas + name),
        })
    },
  },
})

/**
 * The backgrounds of the themes are AVIF, which takes half the space of WebP. The app for Linux runs in the WebKit of
 * Ubuntu, which is built without it and would show nothing. So it gets the WebP files beside them.
 */
const pictures =
  process.env.TAURI_ENV_PLATFORM === 'linux'
    ? [{ find: /(\/pictures\/.+)\.avif$/, replacement: '$1.webp' }]
    : []

/**
 * The apps for Linux and Android get them all. A page can keep no secret and is only known to Dropbox, which needs none.
 * The web app of a server gets nothing, because the server has registrations of its own.
 */
const cloudsFor = (mode: string) =>
  mode === 'demo'
    ? registrationsFrom({ DROPBOX_CLIENT_ID: process.env.DROPBOX_CLIENT_ID })
    : process.env.TAURI_ENV_PLATFORM
      ? registrationsFrom(process.env)
      : {}
/** Only the app asks for it. The files of the web app keep their names as long as nothing in them changes. */
const build = process.env.TAURI_ENV_PLATFORM ? Date.now().toString(36) : ''

export default defineConfig(({ mode }) => ({
  base: './',
  define: {
    __CLOUDS__: JSON.stringify(cloudsFor(mode)),
    __BUILD__: JSON.stringify(build),
    __BUILT__: Date.now(),
  },
  plugins: [
    react(),
    tailwind(),
    contentPolicy(),
    letters(),
    page(),
    publish(),
    ...(process.env.TAURI_ENV_PLATFORM ? [leaveOut()] : []),
  ],
  resolve: {
    alias: [
      {
        find: 'cssomnom/parse',
        replacement: fileURLToPath(
          new URL('../../packages/core/src/content/no-styles.ts', import.meta.url),
        ),
      },
      ...pictures,
    ],
  },
  worker: { format: 'es' },
  server: { port: 5173, proxy: { '/api': server, '/dav': server } },
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 1000,
    assetsInlineLimit: 2048,
    // Android looks for news with a page of its own, see src/client/background.ts.
    rollupOptions: {
      input: [
        'index.html',
        ...(process.env.TAURI_ENV_PLATFORM === 'android' ? ['background.html'] : []),
      ],
    },
  },
}))
