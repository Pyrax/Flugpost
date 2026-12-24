import { fileURLToPath } from 'node:url'
import tailwind from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { registrationsFrom } from '../../packages/core/src/clouds/registrations.ts'

const server = process.env.FLUGPOST_SERVER ?? 'http://localhost:4400'

/**
 * Pictures and media of articles may come from anywhere, scripts only from here. The policy is part of the page,
 * so it holds on every server and in the desktop app, whose commands use the addresses that start with ipc.
 */
const policy = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  'img-src * data: blob:',
  'media-src * data: blob:',
  "font-src 'self' data:",
  "connect-src 'self' ipc: http://ipc.localhost data:",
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

/** The packages of the fonts bring an older format along, which no browser that runs this app ever asks for. */
const onlyWoff2 = (): Plugin => ({
  name: 'only-woff2',
  enforce: 'pre',
  transform: (code, id) =>
    id.includes('@fontsource/')
      ? code.replace(/,\s*url\([^)]+\.woff\)\s*format\('woff'\)/g, '')
      : undefined,
})

/** Only the apps for Linux and Android get them. The web app is public, and its server has registrations of its own. */
const clouds = process.env.TAURI_ENV_PLATFORM ? registrationsFrom(process.env) : {}
/** Only the app asks for it. The files of the web app keep their names as long as nothing in them changes. */
const build = process.env.TAURI_ENV_PLATFORM ? Date.now().toString(36) : ''

export default defineConfig({
  base: './',
  define: { __CLOUDS__: JSON.stringify(clouds), __BUILD__: JSON.stringify(build) },
  plugins: [react(), tailwind(), contentPolicy(), onlyWoff2()],
  resolve: {
    alias: {
      'cssomnom/parse': fileURLToPath(
        new URL('../../packages/core/src/content/no-styles.ts', import.meta.url),
      ),
    },
  },
  worker: { format: 'es' },
  server: { port: 5173, proxy: { '/api': server } },
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 900,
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
