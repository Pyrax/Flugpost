import { defineConfig } from '@playwright/test'

/** Each start of Playwright empties its own folder, also while another one still runs. */
const demo = 'node_modules/.cache/flugpost-demo.json'

/**
 * A few flows through the demo, which is the real app with a real engine and invented news.
 * They need no server, no network and no download: the browser is the Chrome that is already there.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // Each page has threads of its own, so not every processor gets a flow. A busy computer gets time.
  workers: '75%',
  timeout: 40_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173',
    channel: process.env.CHROMIUM ? undefined : 'chrome',
    launchOptions: { executablePath: process.env.CHROMIUM },
    contextOptions: { reducedMotion: 'reduce' },
    locale: 'en-GB',
  },
  projects: [
    { name: 'demo', testMatch: 'demo.setup.ts', metadata: { demo } },
    // The longest flows come first, so that no processor waits for them at the end.
    {
      name: 'browser',
      testMatch: 'browser.spec.ts',
      // Shorter than `patience` in client/browser/tabs.ts, or nobody sees that one tab does not answer the others.
      expect: { timeout: 7000 },
    },
    {
      name: 'app',
      testMatch: 'app.spec.ts',
      dependencies: ['demo'],
      use: { storageState: demo },
    },
  ],
  webServer: {
    command: 'pnpm --filter @flugpost/web demo:build && pnpm --filter @flugpost/web demo:preview',
    // The Dropbox of the tests knows everyone, see e2e/world.ts.
    env: { DROPBOX_CLIENT_ID: 'nobody' },
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
})
