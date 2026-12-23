import tailwind from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const server = process.env.FLUGPOST_SERVER ?? 'http://localhost:4400'

export default defineConfig({
  base: './',
  plugins: [react(), tailwind()],
  server: { port: 5173, proxy: { '/api': server } },
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  build: { target: 'es2023', chunkSizeWarningLimit: 900, assetsInlineLimit: 2048 },
})
