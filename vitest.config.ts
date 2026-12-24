import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const execArgv = ['--disable-warning=ExperimentalWarning']

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'node', include: ['{apps,packages}/*/test/**/*.test.ts'], execArgv } },
      {
        // The same engine once more, with only those functions that JavaScript has on a phone.
        test: {
          name: 'phone',
          include: ['packages/core/test/**/*.test.ts'],
          // Plugins run only in the browser and in the desktop app.
          exclude: ['**/plugins.test.ts'],
          setupFiles: ['apps/phone/test/engine.ts'],
          server: { deps: { inline: ['linkedom', '@mozilla/readability'] } },
          execArgv,
        },
        // As in apps/phone/lynx.config.ts.
        resolve: {
          alias: {
            'cssomnom/parse': fileURLToPath(
              new URL('./packages/core/src/content/no-styles.ts', import.meta.url),
            ),
          },
        },
      },
    ],
  },
})
