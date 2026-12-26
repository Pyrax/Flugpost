import { test as base, expect, type Page } from '@playwright/test'
import { openWorld, rss } from './world.ts'

/** The page without a server, among websites, a Dropbox and a phone that exist only here. */
const test = base.extend<{ world: Awaited<ReturnType<typeof openWorld>> }>({
  storageState: { cookies: [], origins: [] },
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
  await page.getByRole('button', { name: 'Connect your storage' }).click()
  await page.getByRole('button', { name: 'Dropbox' }).click()
  await page.getByLabel('Code from the page').fill('code')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByText(/Last synced/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Unread 1' })).toBeVisible()
  // This page cannot read the website, and says so until the phone has been there.
  await page.goto('/#/feeds')
  await expect(page.getByText(/lets no page in a browser read it/)).toBeVisible()
  await expect
    .poll(() => [...world.files.keys()].some((name) => name.endsWith('.reader')))
    .toBe(true)
  await phone.client.call('sync.now', {})
  await phone.tick()
  await page.getByRole('button', { name: 'Check for new articles' }).click()
  await expect(page.getByText(/lets no page in a browser read it/)).toBeHidden()
  await page.goto('/#/unread')
  await bookmark(page, 'A door shuts')
  await expect(page.getByRole('region', { name: 'A door shuts' }).getByText('Bang.')).toBeVisible()
  await page.goto('/#/settings/sync')
  await page.getByRole('button', { name: 'Sync now' }).click()
  await expect.poll(bookmarks).toEqual(['A door shuts', 'A window shuts'])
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
    return found.every(Boolean)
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
  await start(page)
  await follow(page, open, 'Open')
  await finish(page)
  const other = await context.newPage()
  await other.goto('/#/unread')
  await expect(article(other, 'A bridge opens')).toBeVisible()
  await page.goto('/#/settings/browser')
  await page.getByRole('button', { name: 'Delete everything here' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  for (const one of [page, other])
    await expect(one.getByRole('button', { name: 'Start in this browser' })).toBeVisible()
  await start(page)
  await expect(page.getByRole('button', { name: /Unsubscribe/ })).toHaveCount(0)
})
