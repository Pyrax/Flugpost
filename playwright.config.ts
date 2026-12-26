import { defineConfig } from '@playwright/test'

/**
 * A few flows through the demo, which is the real app with a real engine and invented news.
 * They need no server, no network and no download: the browser is the Chrome that is already there.
 */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  timeout: 20_000,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173',
    channel: process.env.CHROMIUM ? undefined : 'chrome',
    launchOptions: { executablePath: process.env.CHROMIUM },
    contextOptions: { reducedMotion: 'reduce' },
    locale: 'en-GB',
    // Most flows go through the demo. The others choose for themselves, see e2e/browser.spec.ts.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: 'http://localhost:4173',
          localStorage: [{ name: 'flugpost-choice', value: 'demo' }],
        },
      ],
    },
  },
  webServer: {
    command: 'pnpm --filter @flugpost/web demo:build && pnpm --filter @flugpost/web demo:preview',
    // The Dropbox of the tests knows everyone, see e2e/world.ts.
    env: { DROPBOX_CLIENT_ID: 'nobody' },
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
})
