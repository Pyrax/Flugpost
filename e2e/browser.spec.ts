import { test as base, expect, type Page } from '@playwright/test'
import { openWorld, rss } from './world.ts'

/** The page without a server, among websites, a Dropbox and a phone that exist only here. */
const test = base.extend<{ world: Awaited<ReturnType<typeof openWorld>> }>({
  world: async ({ context }, use) => use(await openWorld(context)),
})

const open = 'https://open.example/feed'
const closed = 'https://closed.example/feed'

async function start(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByRole('button', { name: 'Start in this browser' }).click()
  await expect(page.getByRole('heading', { name: 'What do you want to read?' })).toBeVisible()
}

async function follow(page: Page, address: string, title: string): Promise<void> {
  await page.getByRole('textbox').first().fill(address)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: `Unsubscribe from ${title}` })).toBeVisible()
}

async function finish(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('button', { name: 'Start reading' }).click()
}

/** From the first screen on. */
async function connect(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Connect your storage' }).click()
  await page.getByRole('button', { name: 'Dropbox' }).click()
  await page.getByLabel('Code from the page').fill('code')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByText(/Last synced/)).toBeVisible()
}

/** All that the page has in this browser. */
const kept = (page: Page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const files = await Array.fromAsync(root.keys())
    return { files, local: { ...localStorage }, session: { ...sessionStorage } }
  })

const article = (page: Page, title: string) =>
  page.getByRole('link', { name: new RegExp(title) }).first()

async function bookmark(page: Page, title: string): Promise<void> {
  await article(page, title).click()
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(title) })).toBeVisible()
  await page.keyboard.press('s')
  await expect(page.getByRole('button', { name: 'Bookmarked', exact: true })).toBeVisible()
}

test('keeps feeds and bookmarks in this browser, for all tabs', async ({
  page,
  world,
  context,
}) => {
  world.websites.set(open, {
    isOpen: true,
    body: rss('Open', [
      ['A bridge opens', 'At last.'],
      ['A tunnel closes', 'For good.'],
    ]),
  })
  await start(page)
  await follow(page, open, 'Open')
  await finish(page)
  await expect(article(page, 'A bridge opens')).toBeVisible()

  // A second tab goes through the first one.
  const other = await context.newPage()
  await other.goto('/#/unread')
  await bookmark(other, 'A bridge opens')
  await page.goto('/#/bookmarks')
  await expect(article(page, 'A bridge opens')).toBeVisible()

  // The first tab had the database. When it is closed, the other one goes on.
  await page.close()
  await other.goto('/#/bookmarks')
  await expect(article(other, 'A bridge opens')).toBeVisible()
  await other.goto('/#/unread')
  await bookmark(other, 'A tunnel closes')
  const third = await context.newPage()
  await third.goto('/#/bookmarks')
  await expect(article(third, 'A tunnel closes')).toBeVisible()

  // Now no tab is left that could remember it.
  for (const one of [other, third]) await one.close()
  const later = await context.newPage()
  await later.goto('/#/bookmarks')
  await expect(article(later, 'A tunnel closes')).toBeVisible()
})

test('reads through a Dropbox what a phone has left there', async ({ page, world }) => {
  world.websites.set(closed, {
    isOpen: false,
    body: rss('Closed', [
      ['A door shuts', 'Bang.'],
      ['A window shuts', 'Clack.'],
    ]),
  })
  const phone = await world.openPhone()
  const bookmarks = async () => {
    await phone.client.call('sync.now', {})
    const { articles } = await phone.client.call('articles.list', { view: 'bookmarks' })
    return articles.map(({ title }) => title).sort()
  }
  await phone.client.call('feeds.add', { url: closed })
  const { articles } = await phone.client.call('articles.list', { query: 'window' })
  await phone.client.call('articles.mark', { ids: articles.map(({ id }) => id), bookmarked: true })
  expect(await bookmarks()).toEqual(['A window shuts'])

  await start(page)
  await connect(page)
  await expect(page.getByRole('link', { name: 'Feeds 1' })).toBeVisible()
  // This page cannot read the website, and says so until the phone has been there.
  await page.goto('/#/feeds')
  const problem = page.getByRole('link', { name: /lets no page in a browser read it/ })
  await expect(problem).toBeVisible()
  await expect
    .poll(() => [...world.files.keys()].some((name) => name.endsWith('.reader')))
    .toBe(true)
  await phone.client.call('sync.now', {})
  await phone.tick()
  await page.getByRole('button', { name: 'Check for new articles' }).click()
  await expect(problem).toBeHidden()
  await page.goto('/#/unread')
  await bookmark(page, 'A door shuts')
  await expect(page.getByRole('region', { name: 'A door shuts' }).getByText('Bang.')).toBeVisible()
  await page.goto('/#/settings/sync')
  await page.getByRole('button', { name: 'Sync now' }).click()
  await expect.poll(bookmarks).toEqual(['A door shuts', 'A window shuts'])
})

test('shows the rest of an article that only the phone may load', async ({ page, world }) => {
  const ship =
    'The harbour gets a new pier. It is longer than the old one, and larger ships can stop. '
  const whole = (last: string) => ({
    isOpen: false,
    body: `<html><body><article>${`<p>${ship.repeat(3)}</p>`.repeat(3)}<p>${last}</p></article></body></html>`,
  })
  world.websites.set(closed, {
    isOpen: false,
    body: rss('Closed', [
      ['A harbour grows', ship],
      ['A ship leaves', ship],
    ]),
  })
  world.websites.set('https://closed.example/0', whole('The cranes come in spring.'))
  world.websites.set('https://closed.example/1', { isOpen: false, status: 503, body: '' })
  const phone = await world.openPhone()
  await phone.client.call('feeds.add', { url: closed })
  await phone.client.call('sync.now', {})
  await start(page)
  await connect(page)
  const names = () => [...world.files.keys()].join(' ')
  await expect.poll(names).toContain('.reader')
  await phone.client.call('sync.now', {})
  await phone.tick()
  expect(names()).toContain('.texts')
  await page.goto('/#/feeds')
  await page.getByRole('button', { name: 'Check for new articles' }).click()
  await page.goto('/#/unread')
  await article(page, 'A harbour grows').click()
  await expect(page.getByText('The cranes come in spring.')).toBeVisible()

  // The phone could not load this one yet. As soon as it has, whoever still reads can go on.
  await page.goto('/#/unread')
  await article(page, 'A ship leaves').click()
  await expect(page.getByText(/tries to load the rest the next time it runs/)).toBeVisible()
  world.websites.set('https://closed.example/1', whole('It comes back in autumn.'))
  const { articles } = await phone.client.call('articles.list', { query: 'ship leaves' })
  await phone.client.call('articles.loadFull', { id: articles[0]?.id as string })
  await phone.goOn()
  await expect(async () => {
    await page.getByRole('button', { name: 'Try again' }).click({ timeout: 1000 })
    await expect(page.getByText('It comes back in autumn.')).toBeVisible({ timeout: 2000 })
  }).toPass()
})

test('looks different here than on the phone, for whoever wants that', async ({ page, world }) => {
  const { client } = await world.openPhone()
  await client.call('settings.update', { theme: 'station' })
  await client.call('sync.now', {})
  const there = async () => {
    await client.call('sync.now', {})
    const { theme, sounds } = await client.call('settings.get', {})
    return { theme, sounds }
  }
  const theme = page.locator('html')
  const isOwn = page.getByRole('switch', { name: 'Use this look only on this device' })
  await start(page)
  await connect(page)
  await page.goto('/#/settings/appearance')
  await expect(theme).toHaveAttribute('data-theme', 'station')
  await isOwn.click()
  await page.locator('label', { hasText: 'Archive' }).first().click()
  await expect(theme).toHaveAttribute('data-theme', 'archive')
  // The phone hears of this one, so it would also know of the theme.
  await page.getByRole('switch', { name: 'Play the sounds of the theme' }).click()
  await page.goto('/#/settings/sync')
  await page.getByRole('button', { name: 'Sync now' }).click()
  await expect.poll(there).toEqual({ theme: 'station', sounds: false })
  await page.goto('/#/settings/appearance')
  await isOwn.click()
  await expect(theme).toHaveAttribute('data-theme', 'station')
})

test('opens without a connection', async ({ page, world, context }) => {
  world.websites.set(open, { isOpen: true, body: rss('Open', [['A bridge opens', 'At last.']]) })
  await start(page)
  await follow(page, open, 'Open')
  await finish(page)
  // The files of the app come a while after the start, see client/browser/files.ts.
  const isKept = async () => {
    const files: string[] = await (await fetch('./files.json')).json()
    const found = await Promise.all(files.map((file) => caches.match(file, { ignoreVary: true })))
    // Instead of a file that does not exist, this server sends the page. GitHub sends an error, and nothing is kept.
    const isHere = found.every(
      (file) => file && !file.headers.get('content-type')?.includes('html'),
    )
    // The page itself comes last.
    return isHere && Boolean(await caches.match('./', { ignoreVary: true }))
  }
  await expect.poll(() => page.evaluate(isKept), { timeout: 12_000 }).toBe(true)
  await context.setOffline(true)
  await page.goto('/#/unread')
  await page.reload()
  await expect(article(page, 'A bridge opens')).toBeVisible()
  await page.goto('/#/settings/filters')
  await expect(page.getByRole('heading', { name: 'Muting and filters' })).toBeVisible()
})

test('leaves nothing behind when someone deletes everything', async ({ page, world, context }) => {
  world.websites.set(open, { isOpen: true, body: rss('Open', [['A bridge opens', 'At last.']]) })
  await page.goto('/')
  await page.reload()
  // A page keeps the look of the first visit and an empty list of places, which say nothing about anybody.
  const before = await kept(page)
  await start(page)
  await follow(page, open, 'Open')
  await finish(page)
  const other = await context.newPage()
  await other.goto('/#/unread')
  await expect(article(other, 'A bridge opens')).toBeVisible()
  await page.goto('/#/settings/browser')
  await page.getByRole('button', { name: 'Delete everything here' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  for (const one of [page, other]) {
    await expect(one.getByRole('button', { name: 'Start in this browser' })).toBeVisible()
    await one.reload()
    expect(await kept(one)).toEqual(before)
  }
  await start(page)
  await expect(page.getByRole('button', { name: /Unsubscribe/ })).toHaveCount(0)
})

test('saves what someone has typed on a phone when they leave the page', async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://localhost:4173',
    hasTouch: true,
    isMobile: true,
    viewport: { width: 400, height: 800 },
  })
  const world = await openWorld(context)
  world.websites.set(open, { isOpen: true, body: rss('Open', [['A bridge opens', 'At last.']]) })
  const page = await context.newPage()
  await start(page)
  await follow(page, open, 'Open')
  await finish(page)
  await bookmark(page, 'A bridge opens')
  const address = page.url()
  await page.getByRole('button', { name: 'More' }).last().click()
  await page.getByRole('menuitem', { name: 'Write a note' }).click()
  await page.getByRole('textbox', { name: 'Your note' }).fill('Milk and tea')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true })
    Object.defineProperty(document, 'visibilityState', { value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  })
  // The page lets go of its files once everything is written.
  const holds = () => page.evaluate(async () => (await navigator.locks.query()).held?.length)
  await expect.poll(holds).toBe(0)
  await page.close()
  const later = await context.newPage()
  await later.goto(address)
  await expect(later.getByText('Milk and tea')).toBeVisible()
  await context.close()
})

test('begins anew when the data is damaged', async ({ page, context }) => {
  await start(page)
  await page.goto('/icon.svg')
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const root = await navigator.storage.getDirectory()
        const ours = await root.getDirectoryHandle('.flugpost')
        const files = await ours.getDirectoryHandle('.opaque')
        for await (const [, file] of files.entries() as AsyncIterable<
          [string, FileSystemFileHandle]
        >) {
          if ((await file.getFile()).size < 100_000) continue
          // The first 4 kB only say what the file is called.
          const writer = await file.createWritable({ keepExistingData: true }).catch(() => null)
          // The page from before is still letting go of its files.
          if (!writer) return false
          await writer.write({ type: 'write', position: 4096, data: new Uint8Array(4096).fill(7) })
          await writer.close()
          return true
        }
        return false
      }),
    )
    .toBe(true)
  await page.goto('/')
  await expect(
    page.getByRole('heading', { name: 'Your data in this browser is damaged' }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Delete it and begin anew' }).click()
  await expect(page.getByRole('button', { name: 'Start in this browser' })).toBeVisible()
  await context.newPage().then((other) => start(other))
})
