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

const demoText =
  'Try Flugpost, an open-source feed reader, with invented news. No account, nothing to install.'
const demoTags = {
  'og:title': 'Flugpost, the demo',
  'og:description': demoText,
  'og:type': 'website',
  'og:image': 'https://raw.githubusercontent.com/Pyrax/Flugpost/main/docs/pictures/themes.webp',
}

/** The demo as a website of its own: it says what it is, is no app to install, and loads all it needs at once. */
const demo = (): Plugin => ({
  name: 'demo',
  apply: (_, { mode }) => mode === 'demo',
  transformIndexHtml: {
    order: 'post',
    handler: (html, { bundle = {} }) => {
      const files = Object.values(bundle)
      const start = files.find(
        (file) => file.type === 'chunk' && /demo\/index\.ts$/.test(file.facadeModuleId ?? ''),
      )
      const early = start?.type === 'chunk' ? [start.fileName, ...start.imports] : []
      const engine = files.find(({ fileName }) => fileName.endsWith('.wasm'))?.fileName
      return {
        html: html
          .replace(/\s*<link rel="manifest"[^>]*>/, '')
          .replace(/(<meta name="description" content=")[^"]*/, `$1${demoText}`),
        tags: [
          ...Object.entries(demoTags).map(([property, content]) => ({
            tag: 'meta',
            attrs: { property, content },
            injectTo: 'head' as const,
          })),
          ...early
            .filter((file) => !html.includes(file))
            .map((file) => ({
              tag: 'link',
              attrs: { rel: 'modulepreload', crossorigin: true, href: `./${file}` },
              injectTo: 'head' as const,
            })),
          ...(engine
            ? [
                {
                  tag: 'link',
                  attrs: { rel: 'preload', as: 'fetch', crossorigin: true, href: `./${engine}` },
                  injectTo: 'head' as const,
                },
              ]
            : []),
        ],
      }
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

/** Only the apps for Linux and Android get them. The web app is public, and its server has registrations of its own. */
const clouds = process.env.TAURI_ENV_PLATFORM ? registrationsFrom(process.env) : {}
/** Only the app asks for it. The files of the web app keep their names as long as nothing in them changes. */
const build = process.env.TAURI_ENV_PLATFORM ? Date.now().toString(36) : ''

export default defineConfig({
  base: './',
  define: { __CLOUDS__: JSON.stringify(clouds), __BUILD__: JSON.stringify(build) },
  plugins: [
    react(),
    tailwind(),
    contentPolicy(),
    letters(),
    demo(),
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
})
