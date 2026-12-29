import { test as base, expect, type Locator, type Page } from '@playwright/test'
import { published } from '../apps/web/pictures.ts'

/** Every flow also fails when a page logs an error. */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const errors: string[] = []
    page.context().on('weberror', (error) => errors.push(String(error.error())))
    page
      .context()
      .on('console', (message) => message.type() === 'error' && errors.push(message.text()))
    const goto = page.goto.bind(page)
    // Playwright looks less and less often for what is not there yet, and would find the page half a second late.
    const isHere = () => document.querySelector('main') ?? !document.querySelector('#root')
    page.goto = async (...to) => {
      const answer = await goto(...to)
      await page.waitForFunction(isHere)
      return answer
    }
    await use(page)
    expect(errors).toEqual([])
  },
})

test('read, bookmark and find an article again', async ({ page }) => {
  await page.goto('/#/unread')
  await page.getByRole('link', { name: /Night trains return/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Night trains return/ })).toBeVisible()
  await expect(page.getByText('From March, sleeper trains')).toBeVisible()
  await page.keyboard.press('s')

  await page.getByRole('link', { name: 'Bookmarks' }).click()
  await expect(page.getByRole('link', { name: /Night trains return/ })).toBeVisible()

  await page.keyboard.press('/')
  await page.keyboard.type('flamingo')
  await expect(page.getByRole('link', { name: /Flamingos return/ })).toBeVisible()
})

test('the demo keeps what was changed, also in another tab, until it is reset', async ({
  page,
}) => {
  await page.goto('/#/bookmarks')
  const bookmark = page.getByRole('link', { name: /Night trains return/ })
  await expect(page.getByRole('link', { name: /The library that stays open/ })).toBeVisible()
  await expect(bookmark).toBeHidden()
  const other = await page.context().newPage()
  await other.goto('/#/unread')
  await other.getByRole('link', { name: /Night trains return/ }).click()
  await expect(other.getByRole('heading', { level: 1, name: /Night trains/ })).toBeVisible()
  await other.keyboard.press('s')
  // Chrome slows down what is in the background.
  await page.bringToFront()
  await expect(bookmark).toBeVisible()
  await page.reload()
  await expect(bookmark).toBeVisible()

  await page.getByRole('link', { name: 'Demo' }).click()
  await page.getByRole('button', { name: 'Reset the demo' }).click()
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  // The whole demo is built anew, which takes a busy computer some seconds.
  await expect(page.getByText('This is a demo of the feed reader')).toBeVisible({ timeout: 12_000 })
  await page.getByRole('link', { name: 'Bookmarks' }).click()
  await expect(page.getByRole('link', { name: /The library that stays open/ })).toBeVisible()
  await expect(bookmark).toBeHidden()
})

test('an older demo begins anew and keeps the settings, and a broken one does no harm', async ({
  page,
}) => {
  await page.route('/empty', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<link rel="icon" href="data:,">' }),
  )
  /** Changes what the browser has kept, from a page without the app. */
  const change = async (values: object) => {
    await page.goto('/empty')
    await page.evaluate(
      (values) =>
        new Promise((resolve) => {
          const opening = indexedDB.open('flugpost-demo')
          opening.onsuccess = () => {
            const store = opening.result.transaction('values', 'readwrite').objectStore('values')
            const reading = store.get('demo')
            reading.onsuccess = () => {
              store.put({ ...reading.result, ...values }, 'demo').onsuccess = resolve
            }
          }
        }),
      values,
    )
    await page.goto('/#/settings/appearance')
  }
  const colors = page.getByRole('radio', { name: 'High contrast' })
  await page.goto('/#/settings/appearance')
  await page.locator('label', { hasText: 'High contrast' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-picture', 'false')
  await page.reload()
  await expect(colors).toBeChecked()

  await change({ content: 'older' })
  await expect(page.getByText(/^The demo was renewed/)).toBeVisible()
  await expect(colors).toBeChecked()

  await change({ piece: 'broken' })
  await expect(page.getByText(/^The demo was renewed/)).toBeVisible()
  await page.getByRole('link', { name: 'Home' }).click()
  await expect(page.getByRole('link', { name: /Night trains return/ })).toBeVisible()
})

test('the assistant changes settings and folders only after a yes', async ({ page }) => {
  await page.goto('/#/chat')
  await page.getByRole('textbox').fill('Make the app dark')
  await page.keyboard.press('Enter')
  const yes = page.getByRole('button', { name: 'Yes, do it' })
  await expect(yes).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light')
  // Someone who does not see it hears the question, and later the whole answer.
  await expect(page.locator('#said')).toContainText('May I do this?')
  await yes.click()
  await expect(page.locator('.talk').getByText('Done, the appearance is changed.')).toBeVisible()
  await expect(page.locator('#said')).toContainText('Done, the appearance is changed.')
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')

  await page.getByRole('textbox').fill('Sort my feeds into folders by topic.')
  await page.keyboard.press('Enter')
  await expect(page.getByText(/^Put into the new folder “Computers”: .*Night Desk/)).toBeVisible()
  await yes.click()
  await expect(page.locator('.talk').getByText('has the four feeds about software')).toBeVisible()
  await page.getByRole('link', { name: 'Feeds' }).first().click()
  await expect(page.locator('.tree').getByRole('link', { name: 'Computers' })).toBeVisible()
})

test('undoes a change of the assistant after a start, below a question that waits', async ({
  page,
}) => {
  await page.goto('/#/chat')
  await page.getByRole('textbox').fill('Make the app dark')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
  const undo = page.getByRole('button', { name: 'Undo: Changed your settings' })
  await expect(undo).toBeVisible()
  await page.getByRole('textbox').fill('And now')
  await page.reload()
  await expect(page.getByRole('textbox')).toHaveValue('And now')
  await expect(page.getByRole('heading', { name: 'Make the app dark' })).toBeVisible()
  await undo.click()
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light')
  // Whoever uses the keyboard goes on from there.
  await expect(page.getByText('Changed your settings (undone)')).toBeVisible()
  await expect(page.locator('li:focus')).toContainText('undone')
})

test('no word of an answer moves while the assistant writes on', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/#/chat')
  await page.getByRole('textbox').fill('What happened today that I should know?')
  await page.keyboard.press('Enter')
  const moved = await page.evaluate(async () => {
    const places = new Map<string, string>()
    const moved: string[] = []
    for (const end = performance.now() + 5000; performance.now() < end; ) {
      await new Promise(requestAnimationFrame)
      const texts = document.createTreeWalker(
        document.querySelector('.talk .prose') ?? document.createElement('p'),
        NodeFilter.SHOW_TEXT,
      )
      let count = 0
      for (let node = texts.nextNode(); node; node = texts.nextNode())
        for (const { 0: word, index } of (node.textContent ?? '').matchAll(/\S+/g)) {
          const range = new Range()
          range.setStart(node, index)
          range.setEnd(node, index + word.length)
          const { x, y } = range.getBoundingClientRect()
          const name = `${count++} ${word}`
          const place = `${Math.round(x)}, ${Math.round(y)}`
          if (places.has(name) && places.get(name) !== place) moved.push(name)
          places.set(name, place)
        }
      if (texts.root.textContent?.endsWith('since 1986.')) return { count, moved }
    }
    return { count: 0, moved }
  })
  expect(moved.moved).toEqual([])
  expect(moved.count).toBeGreaterThan(40)
})

test('goes back to the same place, and closes what is on top first', async ({ page }) => {
  await page.goto('/#/home')
  const home = page.locator('.home')
  const story = home.getByRole('link', { name: /Flamingos return/ }).first()
  await story.scrollIntoViewIfNeeded()
  // The page is as far down as before, and the same story is under the finger again.
  const where = async () => [
    await home.evaluate((box) => box.scrollTop),
    Math.round((await story.boundingBox())?.y ?? 0),
  ]
  const place = await where()
  await story.click()
  await expect(page.getByRole('heading', { level: 1, name: /Flamingos return/ })).toBeVisible()
  await page.goBack()
  await expect.poll(where).toEqual(place)
  // Also when the page is loaded again, or was put to sleep by the browser.
  await page.reload()
  await expect.poll(where).toEqual(place)
  // Coming back from another page leads to where someone was then, and not to the article from before.
  // Until it stands still, a loaded page goes back to its place. The wheel of a person stops that, a script does not.
  await home.dispatchEvent('wheel')
  await home.evaluate((box) => box.scrollTo(0, 0))
  await page.getByRole('link', { name: 'Feeds' }).click()
  await expect(home).toBeHidden()
  await page.goBack()
  await expect(home).toBeVisible()
  expect(await home.evaluate((box) => box.scrollTop)).toBe(0)
  // Whoever falls asleep over an article finds a new Home in the morning, which begins at its top.
  await story.scrollIntoViewIfNeeded()
  await story.click()
  await expect(home).toBeHidden()
  await page.evaluate(() => {
    const now = Date.now
    for (const isHidden of [true, false]) {
      Object.defineProperty(document, 'hidden', { configurable: true, value: isHidden })
      document.dispatchEvent(new Event('visibilitychange'))
      Date.now = () => now() + 8 * 3_600_000
    }
  })
  await page.goBack()
  await expect(home).toBeVisible()
  expect(await home.evaluate((box) => box.scrollTop)).toBe(0)
  // An action in a menu goes back from the page, and not only from the menu.
  await story.click()
  const more = page.getByRole('article').getByRole('button', { name: 'More' })
  await more.click()
  await page.getByRole('menuitem', { name: 'Mark as unread' }).click()
  await expect(page).toHaveURL(/#\/home$/)
  // From one article to the next, the way back leads to the list, also after a menu was closed.
  await page.goto('/#/unread')
  await page.getByRole('link', { name: /Night trains return/ }).click()
  await more.click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Next article' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Night trains return/ })).toBeHidden()
  await page.goBack()
  await expect(page).toHaveURL(/#\/unread$/)

  await page.goto('/#/settings/connections')
  await page.getByRole('button', { name: 'Telegram' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page).toHaveURL(/connections$/)
})

test('works with a mouse: buttons at an article, a feed into another folder, a list that gets wider', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/#/unread')
  const row = page.locator('.list .row').first()
  const bookmark = page.locator('.pointed').getByRole('button', { name: 'Bookmark' })
  // What is only for a mouse arrives a moment after the page.
  await expect(async () => {
    await page.mouse.move(0, 0)
    await row.hover()
    await expect(bookmark).toBeVisible({ timeout: 200 })
  }).toPass()
  await bookmark.click()
  await expect(row.getByLabel('Bookmarked')).toBeVisible()

  const folder = (name: string) => page.locator('[data-folder]').filter({ hasText: name })
  const feed = page.locator('.tree').getByRole('link', { name: /Hafenpost/ })
  await feed.dragTo(folder('Science'))
  await expect(folder('Science')).toContainText('Hafenpost')
  await page.keyboard.press('z')
  await expect(folder('World')).toContainText('Hafenpost')

  const before = (await row.boundingBox())?.width ?? 0
  await page.getByRole('separator').hover()
  await page.mouse.down()
  await page.mouse.move(800, 400)
  await page.mouse.up()
  expect((await row.boundingBox())?.width).toBeGreaterThan(before + 50)
})

test('closes a folder on the page of all feeds and in the list at the side, and still finds what is in it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 700, height: 1000 })
  await page.goto('/#/feeds')
  const world = page.getByRole('button', { name: /^World \d/ })
  const feed = page.locator('#main').getByRole('link', { name: 'Hafenpost' })
  await expect(feed).toBeVisible()
  await world.focus()
  await page.keyboard.press('Enter')
  await expect(world).toHaveAttribute('aria-expanded', 'false')
  await expect(feed).toBeHidden()
  const filter = page.getByLabel('Filter your feeds')
  await filter.fill('hafen')
  await expect(feed).toBeVisible()
  await filter.fill('')
  await expect(feed).toBeHidden()

  await page.getByRole('button', { name: 'Options for Kernel Weekly' }).click()
  await page.getByRole('menuitem', { name: 'Edit' }).click()
  const choice = page.getByLabel('Folder', { exact: true })
  await choice.selectOption('World')
  await expect(choice.locator('option:checked')).toHaveText('World')
  await page.getByRole('button', { name: 'Done' }).click()
  const moved = page.locator('#main').getByRole('link', { name: 'Kernel Weekly' })
  await expect(moved).toBeHidden()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(moved).toBeVisible()

  await page.getByRole('link', { name: /unread in World$/ }).click()
  await expect(page).toHaveURL(/#\/folder\//)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const folder = page.locator('.tree [data-folder]').filter({ hasText: 'World' })
  await expect(folder.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
  const other = page.locator('.tree').getByRole('link', { name: /Kernel Weekly/ })
  // What is only for a mouse arrives a moment after the page.
  await expect(async () => {
    await other.dragTo(folder)
    await expect(page.getByText('Kernel Weekly is now in World')).toBeVisible({ timeout: 500 })
  }).toPass()
  await expect(other).toBeHidden()
  await folder.getByRole('button').click()
  await expect(folder).toContainText('Kernel Weekly')
})

test('marks a list as read with a key, also behind an article that covers it', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 })
  await page.goto('/#/unread')
  await page.locator('.list .row').first().click()
  await expect(page.locator('.reader-text')).toBeVisible()
  await page.keyboard.press('Shift+A')
  await expect(page.getByText(/marked as read/).first()).toBeVisible()
})

test('leads to the list that a key or a name says, also after a folder is gone', async ({
  page,
}) => {
  await page.goto('/#/home')
  await expect(page.locator('.home .story').first()).toBeVisible()
  const go = async (key: string, address: string) => {
    await page.keyboard.press('g')
    await page.keyboard.press(key)
    await expect(page).toHaveURL(new RegExp(`#/${address}$`))
  }
  await go('u', 'unread')
  await go('h', 'home')
  await go('a', 'all')
  await page.locator('.tree').getByRole('link', { name: 'World' }).click()
  await expect(page).toHaveURL(/#\/folder\//)
  await page.locator('#main').getByRole('button', { name: 'Options for World' }).first().click()
  await page.getByRole('menuitem', { name: 'Delete the folder' }).click()
  await expect(page).toHaveURL(/#\/unread$/)
  await go('h', 'home')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Feeds' }).click()
  await expect(page).toHaveURL(/#\/unread$/)
  await expect(page.locator('.list .row').first()).toBeVisible()
})

test('has everything about the feeds beside the lists', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // Such a link may be in the bookmarks of the browser, from when there was a page for it.
  await page.goto('/#/feeds')
  await expect(page).toHaveURL(/#\/unread$/)
  const names = page.getByRole('navigation', { name: 'Main' })
  await expect(names.getByRole('link')).toHaveText([/^Home/, /^Feeds/, /^Bookmarks/, /^Summaries/])
  await expect(names.getByRole('link', { name: 'Feeds' })).toHaveAttribute('aria-current', 'page')
  const tree = page.locator('.tree')
  await tree.getByRole('link', { name: 'All articles' }).click()
  await expect(page).toHaveURL(/#\/all$/)

  await tree.getByRole('button', { name: 'Add a feed' }).click()
  const adding = page.getByRole('dialog', { name: 'Add a feed' })
  await expect(adding.getByLabel('Website or feed')).toBeFocused()
  await adding.getByRole('button', { name: 'Discover feeds' }).click()
  await expect(adding).toBeHidden()
  await expect(page.getByRole('heading', { level: 1, name: 'Discover' })).toBeVisible()
  await expect(tree.getByRole('link', { name: 'Discover' })).toHaveAttribute('aria-current', 'page')
  await tree.getByRole('link', { name: 'Statistics' }).click()
  await expect(page.getByRole('heading', { name: 'What your feeds send' })).toBeVisible()
  // From another page, its name leads to the list that was open there.
  await names.getByRole('link', { name: 'Bookmarks' }).click()
  await names.getByRole('link', { name: 'Feeds' }).click()
  await expect(page).toHaveURL(/#\/all$/)

  await tree.getByRole('button', { name: 'New folder' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('Quiet')
  await page.keyboard.press('Enter')
  const folder = tree.getByRole('link', { name: 'Quiet' })
  await expect(folder).toBeVisible()
  await page.keyboard.press('Escape')
  await tree.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Import feeds' }).waitFor()
  await page.getByRole('menuitemcheckbox', { name: 'Hide feeds without news' }).click()
  await expect(folder).toBeHidden()
  await expect(tree.getByRole('link', { name: 'World' })).toBeVisible()
})

test('shows the feeds above the list where there is no room beside it', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto('/#/unread')
  const tree = page.locator('.tree')
  const show = page.getByRole('button', { name: 'Show feeds' })
  await expect(tree).toBeHidden()
  await show.click()
  await expect(tree.getByRole('link', { name: 'Unread' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(tree).toBeHidden()
  await expect(show).toBeFocused()
  await show.click()
  await expect(tree).toBeVisible()
  await page.goBack()
  await expect(tree).toBeHidden()
  await expect(page).toHaveURL(/#\/unread$/)
  await show.click()
  await tree.getByRole('link', { name: 'Tagwerk' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Tagwerk' })).toBeVisible()
  await expect(tree).toBeHidden()
  // With enough room it stands beside the list, and with less again it does not cover the list by itself.
  await page.setViewportSize({ width: 1400, height: 800 })
  await expect(tree).toBeVisible()
  await page.setViewportSize({ width: 1000, height: 800 })
  await expect(tree).toBeHidden()
  await show.click()
  await page.setViewportSize({ width: 700, height: 800 })
  await expect(tree).toBeHidden()
  await expect(show).toBeHidden()
})

test('a folder can be kept off Home, and stays in the lists', async ({ page }) => {
  await page.goto('/')
  const home = page.locator('.home')
  const [ours, other] = [/Night trains return/, /Linux update costs/].map((name) =>
    home.getByRole('link', { name }).first(),
  )
  const folders = page.getByRole('button', { name: 'Folders on Home' })
  const choice = (name: string) => page.getByRole('menuitemcheckbox', { name })
  await expect(ours).toBeVisible()
  await folders.click()
  await expect(choice('World')).toBeChecked()
  const { y } = (await folders.boundingBox()) ?? {}
  await choice('World').click()
  await expect(home.getByRole('link', { name: /Night trains return/ })).toHaveCount(0)
  await expect(other).toBeVisible()
  // The stories above need another height now, and the list stays where it was.
  expect((await folders.boundingBox())?.y).toBeCloseTo(y ?? 0, 0)
  await page.keyboard.press('Escape')

  await page.goto('/#/unread')
  await expect(page.getByRole('link', { name: /Night trains return/ })).toBeVisible()
  await page.locator('.tree').getByRole('link', { name: 'World' }).click()
  await page.getByRole('button', { name: 'Options for World' }).first().click()
  await expect(choice('Show on Home')).not.toBeChecked()
  await choice('Show on Home').click()
  await expect(page.getByText('World is on Home again')).toBeVisible()
  await page.getByRole('link', { name: 'Home', exact: true }).click()
  await expect(ours).toBeVisible()

  // Without any of them, there is still a way to bring them back, and on a phone one to the lists.
  await folders.click()
  for (const name of ['World', 'Economy', 'Tech', 'Security', 'Science']) await choice(name).click()
  await expect(page.getByRole('heading', { name: 'No feed is shown on Home' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.filters').getByRole('link', { name: /^Unread/ })).toBeVisible()
  // The page waits until someone has chosen all that they want.
  await folders.click()
  for (const name of ['Tech', 'Science']) await choice(name).click()
  await page.keyboard.press('Escape')
  await expect(other).toBeVisible()
})

test('takes the feeds away from above the list as soon as something else is wanted', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto('/#/home')
  await expect(page.locator('.home .story').first()).toBeVisible()
  const tree = page.locator('.tree')
  const show = page.getByRole('button', { name: 'Show feeds' })
  // Asking for them again while they are there still leaves them the first thing that the way back closes.
  for (const key of ['g', 'f', 'g', 'f']) await page.keyboard.press(key)
  await expect(tree).toBeVisible()
  await page.goBack()
  await expect(tree).toBeHidden()
  await expect(page).toHaveURL(/#\/unread$/)
  // No key goes on below them, where nobody sees the focus.
  await show.click()
  await tree.getByRole('link', { name: 'Statistics' }).focus()
  await page.keyboard.press('Tab')
  await expect(tree).toBeHidden()
  await expect(show).toBeFocused()
  await show.click()
  await page.getByRole('link', { name: 'Search' }).click()
  await expect(page.locator('#search')).toBeFocused()
  await expect(tree).toBeHidden()

  // A folder that is deleted there takes its page with it.
  await page.goto('/#/unread')
  await show.click()
  await tree.getByRole('link', { name: 'Tech' }).click()
  await expect(page).toHaveURL(/#\/folder\//)
  await show.click()
  await tree.getByRole('link', { name: 'Tech' }).hover()
  await tree.getByRole('button', { name: 'Options for Tech' }).click()
  await page.getByRole('menuitem', { name: 'Delete the folder' }).click()
  await expect(page).toHaveURL(/#\/unread$/)
  await expect(tree).toBeHidden()
  // The page before it is the same list, so the way back leads on to the search, and never to the folder.
  await page.goBack()
  await expect(page).toHaveURL(/#\/search$/)
})

test('stays in the settings when the AI goes away beside the assistant', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.goto('/#/settings/ai')
  await page.getByRole('button', { name: 'Options for Demo AI' }).waitFor()
  await page.keyboard.press('a')
  await expect(page.locator('.chat-panel').getByRole('textbox')).toBeFocused()
  await page.getByRole('button', { name: 'Options for Demo AI' }).press('Enter')
  await page.getByRole('menuitem', { name: 'Disconnect' }).press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).press('Enter')
  const connect = { name: 'Connect an AI', exact: true }
  await expect(page.locator('.chat-panel').getByRole('button', connect)).toBeVisible()
  await expect(page.locator('#main').getByRole('button', connect)).toBeFocused()
})

test('says at a plugin what went wrong in it, until it works again', async ({ page }) => {
  const plugin = {
    ...{ flugpost: 1, id: 'wind', name: 'Wind', version: '1' },
    hooks: { page: { title: 'Wind' } },
    // It keeps something the first time, and then works.
    code: `flugpost.on('page', async () => {
      const { kept } = flugpost
      await flugpost.keep('again')
      if (!kept) throw new Error('No wind today')
      flugpost.show('A light breeze')
    })`,
  }
  await page.goto('/#/settings/plugins')
  const choosing = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'From files' }).click()
  const file = { name: 'wind.json', mimeType: 'application/json' }
  await (await choosing).setFiles({ ...file, buffer: Buffer.from(JSON.stringify(plugin)) })
  await page.getByRole('button', { name: 'Install' }).click()
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await expect(page.getByText('Wind: No wind today')).toBeVisible()
  await page.goto('/#/settings/plugins')
  const problem = page.getByText(/^Did not work .*: No wind today$/)
  await expect(problem).toBeVisible()
  await page.goto('/#/plugin/wind')
  await expect(page.frameLocator('iframe').getByText('A light breeze')).toBeVisible()
  await page.goto('/#/settings/plugins')
  await expect(page.getByRole('switch', { name: 'Wind' })).toBeVisible()
  await expect(problem).toBeHidden()

  // What an app leaves behind that code without an end has stopped. The next one switches the plugin off by itself.
  const busy = JSON.stringify({ id: 'wind', place: 'page' })
  await page.evaluate((busy) => localStorage.setItem('flugpost:plugin-busy', busy), busy)
  const next = await page.context().newPage()
  await next.goto('/#/settings/plugins')
  await expect(next.getByText('Wind got stuck, so it is switched off.')).toBeVisible()
  await expect(next.getByRole('switch', { name: 'Wind' })).not.toBeChecked()
  await expect(next.getByText(/^Did not work .*: It got stuck/)).toBeVisible()
})

test('a screen reader goes on in the page that was opened', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  // The line of a feed that goes takes the focus with it, so the next one gets it.
  await page.goto('/#/feeds')
  await page.getByRole('button', { name: 'Options for Tagwerk' }).press('Enter')
  await page.getByRole('menuitem', { name: 'Unsubscribe' }).press('Enter')
  await expect(page.getByRole('button', { name: 'Options for Tech' })).toBeFocused()
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeFocused()
  const link = page.getByRole('link', { name: 'Muting and filters' })
  // It leaves with its page, and the focus with it.
  await link.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Muting and filters' })).toBeFocused()
  await expect(page).toHaveTitle('Muting and filters · Settings · Flugpost')
  await page.goBack()
  await expect(link).toBeFocused()
  await page.goto('/#/feeds')
  await expect(page.getByRole('main')).toBeFocused()
  // It reads a link as a whole, so the link has to tell the language of its title.
  await page.goto('/#/home')
  const story = page.locator('.home').getByRole('link', { name: /^Night trains return/ })
  await expect(story.first()).toHaveAttribute('lang', 'en')
})

test('follows something by its name on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/#/feeds/discover')
  await page.getByRole('button', { name: 'YouTube' }).click()
  // An open window that nobody sees would block the whole page.
  await expect(page.getByRole('dialog').getByLabel('@name of the channel, or link')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog')).toBeHidden()
})

test('begins with the first articles, also after a step back', async ({ page }) => {
  await page.goto('/?empty#/home')
  await page.getByLabel('Website or feed').fill('https://hafenpost.example/feed')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Choose a look' })).toBeVisible()
  await page.goBack()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  const start = page.getByRole('button', { name: 'Start reading' })
  await expect(start).toBeVisible()
  // However far someone looked through the themes, the first Home begins at its top.
  const down = (box: Element) => {
    box.scrollTo(0, 200)
    return new Promise<number>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done(box.scrollTop))),
    )
  }
  expect(await page.locator('main').evaluate(down)).toBe(200)
  await start.click()
  await expect(page.getByRole('link', { name: /Night trains return/ }).first()).toBeVisible()
  expect(await page.locator('.home').evaluate((box) => box.scrollTop)).toBe(0)
})

test('photos that got lost in a tunnel come back on their own, also on the board of the airship', async ({
  page,
}) => {
  // The browser believes to be online all the time, as many phones do. A page of nothing is no picture.
  const photos = /\/(earth|kyoto|leds|train)-[^/]+\.webp$/
  await page.route(photos, (route) => route.fulfill({ contentType: 'text/html', body: '' }))
  await page.clock.install()
  await page.goto('/?theme=airship#/home')
  const story = page.locator('.deck-cards .story', { hasText: 'Night trains return' })
  const isPainted = () =>
    page
      .locator('.airship .ship-board:not(.ship-glow) canvas')
      .evaluate((board: HTMLCanvasElement) =>
        board.getContext('2d')?.getImageData(640, 360, 1, 1).data.some(Boolean),
      )
  await expect(story).toBeVisible()
  await expect(story.locator('img')).toHaveCount(0)
  expect(await isPainted()).toBe(false)

  await page.unroute(photos)
  await page.clock.fastForward(5000)
  await expect(story.locator('img')).toBeVisible({ timeout: 7000 })
  await expect.poll(isPainted).toBe(true)
})

test('the website has the pictures that the apps download', async ({ request }) => {
  for (const name of published.values()) {
    const answer = await request.get(`/themes/${name}`)
    expect(answer.headers()['content-type']).toBe(`image/${name.split('.').at(-1)}`)
  }
})

test('light runs over the board of Circuit, and rests when nobody touches it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.install()
  await page.goto('/?theme=circuit#/home')
  const deck = page.locator('.deck')
  await expect(deck.locator('.story-card')).toHaveCount(4)
  const isLit = () =>
    deck
      .locator('canvas')
      .evaluateAll((sides: HTMLCanvasElement[]) =>
        sides.some((side) =>
          side.getContext('2d')?.getImageData(0, 0, side.width, side.height).data.some(Boolean),
        ),
      )
  await expect.poll(isLit).toBe(true)
  await page.clock.fastForward(70_000)
  await expect(deck).toHaveAttribute('data-resting', 'true')
  await expect.poll(isLit).toBe(false)
  await page.mouse.move(300, 300)
  await expect(deck).toHaveAttribute('data-resting', 'false')
  await expect.poll(isLit).toBe(true)
})

test('light rests longer after each round over all lines of Circuit, until the page loads anew', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.install()
  // Time stands still but for `seconds`, however long the computer takes in between.
  await page.clock.pauseAt(Date.now() + 60_000)
  await page.goto('/?theme=circuit#/home')
  const deck = page.locator('.deck')
  const seconds = async (count: number) => {
    // Someone is there all the time.
    await page.mouse.move(300 + count, 300)
    await page.clock.runFor(count * 1000)
  }
  const isResting = (is: boolean) => expect(deck).toHaveAttribute('data-resting', String(is))
  // The light gets ready together with its canvas.
  const isReady = () => expect(deck.locator('canvas[style]').first()).toBeAttached()
  await isReady()
  const lines = (await deck.locator('.line-pad').getAttribute('d'))?.match(/M/g)?.length ?? 0
  const round = async () => {
    await isResting(false)
    for (let line = 1; line < lines; line++) await seconds(2.4)
    await isResting(false)
    await seconds(3.5)
    await isResting(true)
  }
  await round()
  await seconds(8)
  await isResting(true)
  await seconds(2)
  await round()

  // The way to an article and back does not end a break.
  await deck.locator('.story-card').first().click()
  await page.clock.runFor(1000)
  await expect(page.locator('.article')).toBeVisible()
  await page.goBack()
  await page.clock.runFor(1000)
  await seconds(8)
  await isResting(true)
  await seconds(10)
  await isResting(false)

  await page.reload()
  await isReady()
  await round()
  await seconds(10)
  await isResting(false)
})

for (const theme of [
  'Altitude',
  'Globe',
  'Night market',
  'Airship',
  'Station',
  'Archive',
  'Circuit',
  'Data center',
])
  test(`${theme} fits a phone and opens in light and dark, and its articles scroll`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/#/settings/appearance')
    await page.getByText(theme, { exact: true }).click()
    // Until its files are here, the page looks as before.
    const id = theme.toLowerCase().replace(' ', '-')
    await expect(page.locator('html')).toHaveAttribute('data-theme', id)
    await page.getByRole('link', { name: 'Home' }).click()
    const row = page.locator('.latest .row').first()
    await expect(row).toBeVisible()
    // Nothing goes sideways, and the list has the whole width.
    const home = page.locator('.home')
    expect(await home.evaluate((it) => it.scrollWidth - it.clientWidth)).toBe(0)
    expect((await row.boundingBox())?.width).toBeGreaterThan(340)
    // Fewer dots take less time, above all for the globe.
    await page.setViewportSize({ width: 1280, height: 560 })
    for (const mode of ['Dark', 'Light']) {
      await page.goto('/#/settings/appearance')
      await page.getByText(mode, { exact: true }).click()
      await page.getByRole('link', { name: 'Home' }).click()
      await expect(page.getByRole('link', { name: /Night trains return/ }).first()).toBeVisible()
    }
    // The navigation stays where it is when another page opens.
    const nav = page.getByRole('navigation', { name: 'Main' }).first()
    const left = async () => Math.round((await nav.boundingBox())?.x ?? 0)
    const place = await left()
    for (const name of ['Bookmarks', 'Feeds', 'Home']) {
      await nav.getByRole('link', { name }).click()
      await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
      expect(Math.abs((await left()) - place)).toBeLessThan(2)
    }
    await page.setViewportSize({ width: 320, height: 640 })
    await expect(page.getByRole('link', { name: 'Settings' })).toBeInViewport({ ratio: 1 })
    // An article that was opened on Home has to scroll in every theme.
    await page.setViewportSize({ width: 1280, height: 420 })
    await page
      .getByRole('link', { name: /Night trains return/ })
      .first()
      .click()
    const title = page.getByRole('heading', { level: 1, name: /Night trains return/ })
    await expect(title).toBeInViewport()
    // Not over the title: the greeting of the demo can come there, and then the wheel turns above that.
    const article = page.getByRole('region', { name: /Night trains return/ })
    await article.hover({ position: { x: 90, y: 90 } })
    await page.mouse.wheel(0, 600)
    await expect(title).not.toBeInViewport()
  })

/** The computer of a test may draw so slowly that the hall would keep still, so its time goes on only here. */
async function openHall(page: Page) {
  // Fewer dots take less time.
  await page.setViewportSize({ width: 600, height: 400 })
  await page.clock.install()
  await page.clock.pauseAt(Date.now() + 60_000)
  await page.goto('/?theme=data-center#/home')
  const hall = page.locator('.hall-planes[data-here]')
  // The picture stays visible, because it must not cover the scene.
  const style = '* { visibility: hidden } .hall, .hall-planes { visibility: visible !important }'
  const see = async () => (await page.screenshot({ style })).toString('base64')
  return {
    isThere: () =>
      expect(async () => {
        await page.clock.runFor(200)
        await expect(hall).toBeVisible({ timeout: 100 })
      }).toPass(),
    /** Whether anything in it changes. */
    async lives(): Promise<boolean> {
      const before = await see()
      await page.clock.runFor(400)
      return (await see()) !== before
    },
  }
}

test('the hall of Data center lives, and rests after a minute', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const { isThere, lives } = await openHall(page)
  await isThere()
  expect(await lives()).toBe(true)
  await page.clock.fastForward(70_000)
  await page.clock.runFor(200)
  expect(await lives()).toBe(false)
  await page.mouse.move(300, 200)
  expect(await lives()).toBe(true)
})

test('the hall of Data center goes on after the change from day to night', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' })
  const { isThere, lives } = await openHall(page)
  await isThere()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('.hall')).toHaveAttribute('src', /hall-dark/)
  await isThere()
  expect(await lives()).toBe(true)
})

test('the hall of Data center keeps still for whoever wants less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { isThere, lives } = await openHall(page)
  await isThere()
  await page.clock.runFor(200)
  await page.mouse.move(300, 200)
  expect(await lives()).toBe(false)
})

test('Data center shows its hall as a picture where a part of the scene is missing', async ({
  page,
}) => {
  await page.route(/hall-dark-off/, (route) => route.fulfill({ body: 'No picture' }))
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/?theme=data-center#/home')
  const picture = page.locator('.hall')
  await expect(picture).toHaveAttribute('src', /hall-dark/)
  await expect(page.locator('.hall-planes')).toBeAttached()
  await expect(page.locator('.hall-planes[data-here]')).toHaveCount(0)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(picture).toHaveAttribute('src', /hall-light/)
  await expect(page.locator('.hall-planes[data-here]')).toHaveCount(1)
})

test('the globe names the place of the story that someone points at, and keeps it', async ({
  page,
}) => {
  await page.goto('/?theme=globe#/home')
  const name = page.locator('.globe-name')
  const photo = page.locator('.globe-card')
  for (const [story, place] of [
    ['Kyoto limits visitors', 'Kyoto'],
    ['Night trains return', 'Europe'],
  ] as const) {
    await page.locator('.wire', { hasText: story }).hover()
    await expect(name).toHaveText(place)
    await expect(photo).toContainText(story)
  }
  // On the way to the photo, the mouse leaves the story, and the photo still belongs to it.
  await photo.click()
  await expect(page.getByRole('heading', { level: 1, name: /Night trains return/ })).toBeVisible()
})

test('going back in time in Archive moves nothing on the page', async ({ page }) => {
  await page.goto('/?theme=archive#/home')
  const bar = page.getByRole('slider', { name: 'Go back in time' })
  const heights = () =>
    page
      .locator('.front, .shelf, .deck')
      .evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().height))
  // A low window, one with a narrow list, and a phone.
  for (const [width, height] of [
    [1280, 720],
    [1024, 768],
    [412, 915],
  ] as const) {
    await page.setViewportSize({ width, height })
    await bar.press('Home')
    const before = await heights()
    // With a photo and without, with long headlines and short ones, and at the end, where nothing comes after it.
    for (const key of [...Array(6).fill('ArrowRight'), 'End']) {
      const at = await bar.getAttribute('aria-valuenow')
      await bar.press(key)
      await expect(bar).not.toHaveAttribute('aria-valuenow', String(at))
      expect(await heights()).toEqual(before)
    }
  }
})

test('the photo begins behind the buttons of an article, and nothing stops below them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/?theme=airship#/home')
  await page
    .getByRole('link', { name: /Night trains return/ })
    .first()
    .click()
  const reader = page.locator('.reader')
  const bar = page.locator('.article > .reader-tools')
  await expect(page.locator('.reader-title')).toBeVisible()
  const { y: top = 0, height = 0 } = (await bar.boundingBox()) ?? {}
  expect((await page.locator('.airship-hero').boundingBox())?.y).toBe(top)
  // Whoever goes on with the Tab key sees where they are, also when that was scrolled behind the buttons.
  const outlet = reader.getByRole('link', { name: 'Hafenpost' })
  await outlet.evaluate((link) => {
    const box = link.closest('.reader')
    box?.scrollBy(0, link.getBoundingClientRect().top - box.getBoundingClientRect().top - 9)
  })
  const { x: left = 0, y = 0 } = (await outlet.boundingBox()) ?? {}
  expect(y).toBeLessThan(top + height / 2)
  // Nobody sees the link there, so a click must not open it.
  const address = page.url()
  await page.mouse.click(left + 9, y + 9)
  expect(page.url()).toBe(address)
  await outlet.focus()
  await expect
    .poll(async () => (await outlet.boundingBox())?.y)
    .toBeGreaterThanOrEqual(top + height)
  // The bar lets the mouse through to the photo, but not where its buttons are.
  await reader.evaluate((box) => box.scrollTo(0, 0))
  await bar.getByRole('button', { name: 'More' }).click()
  await expect(page.getByRole('menuitem', { name: 'Open the website' })).toBeVisible()
  await page.keyboard.press('Escape')
  await bar.getByRole('button', { name: 'Back' }).click()
  await expect(page.locator('.reader')).toHaveCount(0)
})

test('an article whose photo is lost begins below its buttons', async ({ page }) => {
  await page.route(/\/train-[^/]+\.webp$/, (route) =>
    route.fulfill({ contentType: 'text/html', body: '' }),
  )
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/?theme=night-market#/home')
  await page
    .getByRole('link', { name: /Night trains return/ })
    .first()
    .click()
  await expect(page.locator('.hero-cut .photo')).toHaveCount(0)
  const { y = 0, height = 0 } = (await page.locator('.article > .reader-tools').boundingBox()) ?? {}
  const title = await page.locator('.reader-title').boundingBox()
  expect(title?.y).toBeGreaterThanOrEqual(y + height)
})

test.describe('with a finger', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 915 } })

  test('a tap beside the feeds on a tablet only closes them', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await page.goto('/#/feeds/statistics')
    const leave = page.getByRole('button', { name: 'Unsubscribe' }).first()
    await expect(leave).toBeVisible()
    await page.getByRole('button', { name: 'Show feeds' }).tap()
    await expect(page.locator('.tree').getByRole('link', { name: 'Unread' })).toBeFocused()
    const { x, y, width, height } = (await leave.boundingBox()) ?? {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    }
    await page.touchscreen.tap(x + width / 2, y + height / 2)
    await expect(page.locator('.tree')).toBeHidden()
    await expect(page.getByText(/^Unsubscribed/)).toBeHidden()
    await expect(leave).toBeVisible()
  })

  test('the article is there again when the assistant closes', async ({ page }) => {
    await page.goto('/#/home')
    // What the Android app hides behind the assistant.
    await page.evaluate(() => document.documentElement.setAttribute('data-shell', 'android'))
    await page
      .getByRole('link', { name: /Night trains return/ })
      .first()
      .tap()
    await page.getByRole('button', { name: 'Ask the assistant' }).tap()
    await expect(page.locator('.main')).toHaveCSS('content-visibility', 'hidden')
    await page.goBack()
    await expect(page.locator('.chat-panel')).toBeHidden()
    await expect(page.locator('.main')).toHaveCSS('content-visibility', 'visible')
    // The card above the chat leads to the same line, and not to another copy of the article.
    const reader = page.locator('.reader')
    await reader.evaluate((box) => box.scrollTo(0, 150))
    await page.getByRole('button', { name: 'Ask the assistant' }).tap()
    await page
      .locator('.chat-panel')
      .getByRole('link', { name: /^About/ })
      .tap()
    await expect(page.locator('.chat-panel')).toBeHidden()
    await expect(page.locator('.main')).toHaveCSS('content-visibility', 'visible')
    expect(await reader.evaluate((box) => box.scrollTop)).toBe(150)
  })

  test('beside a page on a phone, links leave the assistant alone and the back button closes it last', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 915, height: 412 })
    await page.goto('/#/unread')
    const assistant = page.locator('.chat-panel')
    await page.locator('.list a[href*="unread/"]').first().waitFor()
    await page.getByRole('button', { name: 'Assistant' }).first().tap()
    await expect(assistant).toBeVisible()
    await page.locator('.list a[href*="unread/"]').first().tap()
    await expect(page.locator('.reader-title')).toBeVisible()
    await expect(assistant).toBeVisible()
    await page.goBack()
    await expect(page.locator('.reader-title')).toHaveCount(0)
    await expect(assistant).toBeVisible()
    await page.goBack()
    await expect(assistant).toBeHidden()
    await expect(page).toHaveURL(/unread$/)
    // On the page of the assistant, its key and its button leave the chat about an article there.
    await page.locator('.list a[href*="unread/"]').first().tap()
    await page.getByRole('button', { name: 'Ask', exact: true }).tap()
    await assistant.getByRole('button', { name: 'Open as a page' }).tap()
    await expect(assistant).toHaveCount(0)
    await page.keyboard.press('a')
    await expect(page.getByText('Ask about this article')).toBeVisible()
  })

  test('the assistant stays beside the next article, and closes first after the phone was turned', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 915, height: 412 })
    await page.goto('/#/unread')
    const assistant = page.locator('.chat-panel')
    const title = page.locator('.reader-title')
    await page.locator('.list a[href*="unread/"]').first().waitFor()
    await page.getByRole('button', { name: 'Assistant' }).first().tap()
    // An article that opens before it would lie below it.
    await expect(assistant).toBeVisible()
    await page.locator('.list a[href*="unread/"]').first().tap()
    await expect(title).toBeVisible()
    const first = await title.innerText()
    // A menu leaves a place in the history, and the next article takes that of the page below it.
    await page.locator('.reader-tools').getByRole('button', { name: 'More' }).tap()
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await page.getByRole('button', { name: 'Next article' }).tap()
    await expect(title).not.toHaveText(first)
    await expect(assistant).toBeVisible()
    await page.setViewportSize({ width: 412, height: 915 })
    // It has a place of its own above the article as soon as the page knows about its new size.
    await page.waitForFunction(() => history.state.page !== undefined)
    await page.goBack()
    await expect(assistant).toBeHidden()
    await expect(title).toBeVisible()
    await page.goBack()
    await expect(title).toHaveCount(0)
    await expect(page).toHaveURL(/unread$/)
  })

  test('a podcast goes on when another version takes the place of its text', async ({ page }) => {
    // Twenty seconds of silence with 8,000 samples each.
    const size = 160_000
    const file = Buffer.alloc(44 + size, 128)
    file.write('RIFF----WAVEfmt ', 'latin1')
    file.writeUInt32LE(36 + size, 4)
    for (const [at, number] of [16, 0x1_0001, 8000, 8000, 0x8_0001].entries())
      file.writeUInt32LE(number, 16 + 4 * at)
    file.write('data', 36, 'latin1')
    file.writeUInt32LE(size, 40)
    await page.route('https://sound.example/*', (route) => {
      const from = Number(/\d+/.exec(route.request().headers().range ?? '')?.[0] ?? 0)
      const headers = { 'content-range': `bytes ${from}-${file.length - 1}/${file.length}` }
      return route.fulfill({
        status: 206,
        contentType: 'audio/wav',
        headers,
        body: file.subarray(from),
      })
    })
    // The demo has nothing to hear, so one of its articles gets a podcast on the way here.
    const words = 'From March, sleeper trains'
    await page.route(/assets\/demo-.*\.js$/, async (route) => {
      const response = await route.fetch()
      const body = await response.text()
      const sound = '<audio src=https://sound.example/1.wav></audio>'
      await route.fulfill({ response, body: body.replace(words, sound + words) })
    })
    await page.goto('/#/unread')
    await page.getByRole('link', { name: /Night trains return/ }).tap()
    const player = page.locator('.reader audio')
    await player.evaluate(async (sound: HTMLAudioElement) => {
      sound.muted = true
      sound.currentTime = 4
      await sound.play()
    })
    const isFrom = (place: number, isPaused: boolean) =>
      expect
        .poll(() =>
          player.evaluate(
            ({ paused, currentTime }: HTMLAudioElement, place) => [paused, currentTime >= place],
            place,
          ),
        )
        .toEqual([isPaused, true])
    const first = await player.elementHandle()
    await page.getByRole('button', { name: 'Rewrite with AI' }).tap()
    await page.getByText('Main points', { exact: true }).tap()
    await expect(page.locator('.versions')).toBeVisible()
    await expect(page.locator('#said')).toContainText('Rewritten by AI')
    await expect.poll(() => first?.evaluate((sound) => sound.isConnected)).toBe(false)
    await isFrom(4, false)
    await player.evaluate((sound: HTMLAudioElement) => {
      sound.pause()
      sound.currentTime = 12
    })
    await page.getByText('Original', { exact: true }).tap()
    await expect(page.getByText(words)).toBeVisible()
    await isFrom(12, true)
    // A part of the app that is still loading would count as an error once the test is over.
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('the back button always shows another page', async ({ page }) => {
    await page.goto('/#/bookmarks')
    const feeds = page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Feeds' })
    const tab = page.getByRole('group', { name: 'Feeds' }).getByText('Statistics')
    for (let round = 0; round < 2; round++) {
      await feeds.tap()
      await expect(page).toHaveURL(/feeds$/)
      await tab.tap()
      await expect(page).toHaveURL(/feeds\/statistics$/)
    }
    await page.goBack()
    await expect(page).toHaveURL(/bookmarks$/)
  })

  test('Home fits the screen again after the phone was turned', async ({ page }) => {
    await page.goto('/#/home')
    const latest = page.locator('.latest')
    await expect(latest).toBeVisible()
    const right = () => latest.evaluate((list) => list.getBoundingClientRect().right)
    await page.setViewportSize({ width: 915, height: 412 })
    await expect.poll(right).toBeGreaterThan(800)
    // The rows out of sight remember how wide they were here once two pictures were drawn.
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    await page.setViewportSize({ width: 412, height: 915 })
    await expect.poll(right).toBeLessThanOrEqual(412)
  })

  /** The page remembers what someone reads 250 milliseconds after it has moved. */
  const remembered = (page: Page) =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 250))),
        ),
    )

  test('keeps the story that someone reads on Home when the phone is turned', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 })
    await page.goto('/#/home')
    const row = page.locator('.latest .row').nth(30)
    /** Not at the edge, where a story above it would push it out of sight. */
    const read = async () => {
      await row.evaluate((it) => {
        it.scrollIntoView()
        it.closest('.home')?.scrollBy(0, -250)
      })
      await remembered(page)
    }
    await read()
    await page.setViewportSize({ width: 915, height: 412 })
    await expect(row).toBeInViewport({ ratio: 1 })
    // Also when the phone is turned while its article is open.
    await row.tap()
    await expect(page.locator('.reader')).toBeVisible()
    await page.setViewportSize({ width: 412, height: 915 })
    await page.goBack()
    await expect(row).toBeInViewport({ ratio: 1 })
    // And behind another page, also when it is turned back afterwards.
    await read()
    await page.goto('/#/settings')
    await expect(row).toBeHidden()
    await page.setViewportSize({ width: 915, height: 412 })
    await page.goBack()
    await expect(row).toBeInViewport({ ratio: 1 })
    await remembered(page)
    await page.setViewportSize({ width: 412, height: 915 })
    await expect(row).toBeInViewport({ ratio: 1 })
    // The name of the page leads there as well.
    await page.goto('/#/settings')
    await expect(row).toBeHidden()
    await page.setViewportSize({ width: 915, height: 412 })
    await page.getByRole('link', { name: 'Home' }).tap()
    await expect(row).toBeInViewport({ ratio: 1 })
  })

  test('keeps the place on Feeds and in a summary when the phone is turned', async ({ page }) => {
    const upright = { width: 412, height: 480 }
    const onItsSide = { width: 915, height: 412 }
    const feeds = page.locator('.page')
    const place = (box: Locator) => box.evaluate((it) => it.scrollTop)
    /** Whatever was in the upper third is there again, here and after another page. */
    const turn = async (box: Locator, piece: Locator, other: string) => {
      await page.setViewportSize(upright)
      await expect(piece).toBeVisible()
      await piece.evaluate((it) => {
        it.scrollIntoView()
        it.closest('.page, .reader')?.scrollBy(0, -100)
      })
      const isThere = () => expect(piece).toBeInViewport({ ratio: 1 })
      await remembered(page)
      const before = await place(box)
      await page.setViewportSize(onItsSide)
      await isThere()
      await page.setViewportSize(upright)
      await expect.poll(() => place(box)).toBe(before)

      await page.goto(other)
      await expect(piece).toBeHidden()
      await page.setViewportSize(onItsSide)
      await page.goBack()
      await isThere()
    }
    // On its side, there are two columns of them.
    await page.goto('/#/feeds/discover')
    await turn(feeds, feeds.locator('.feed-row').nth(20), '/#/home')

    await page.goto('/#/summaries')
    await page.locator('.list .row').first().tap()
    const text = page.locator('.reader')
    await turn(text, text.locator('.prose > *').nth(6), '/#/feeds')
  })

  test('a turn does not lead to a feed that a filter has shown before', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 480 })
    await page.goto('/#/feeds')
    const field = page.getByLabel('Filter your feeds')
    const row = page.locator('.feed-row').last()
    await field.fill((await row.locator('a').textContent()) ?? '')
    await row.evaluate((it) => it.scrollIntoView())
    await remembered(page)
    // It is far below again, and nothing has scrolled.
    await field.fill('')
    await field.blur()
    await remembered(page)
    await page.setViewportSize({ width: 915, height: 412 })
    await remembered(page)
    await expect(row).not.toBeInViewport()
  })

  /** A finger on the middle of something, which can move from there. */
  const fingerOn = async (page: Page, place: Locator) => {
    await place.scrollIntoViewIfNeeded()
    const { x, y, width, height } = (await place.boundingBox()) ?? {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    }
    const finger = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', by = 0, down = 0) =>
      finger.send('Input.dispatchTouchEvent', {
        type,
        touchPoints:
          type === 'touchEnd' ? [] : [{ x: x + width / 2 + by, y: y + height / 2 + down }],
      })
    return {
      down: () => touch('touchStart'),
      up: () => touch('touchEnd'),
      slide: async (by: number, down: number) => {
        for (const part of [0.25, 0.5, 0.75, 1]) await touch('touchMove', by * part, down * part)
      },
      async swipe(by: number, down = 0) {
        await touch('touchStart')
        for (const part of [0.25, 0.5, 0.75, 1]) await touch('touchMove', by * part, down * part)
        await touch('touchEnd')
      },
    }
  }

  test('swipes an article on Home and holds it for its menu', async ({ page }) => {
    await page.goto('/#/home')
    const story = page.locator('.home .story').first()
    const finger = await fingerOn(page, story)
    await expect(story).toHaveAttribute('data-read', 'false')
    await finger.swipe(120)
    await expect(story).toHaveAttribute('data-read', 'true')

    await finger.down()
    await page.getByRole('menuitem', { name: 'Bookmark' }).waitFor()
    // Android sends this a moment later, to whatever lies below the finger by then.
    await page.locator('.menu[open]').evaluate((menu) => {
      const init = { bubbles: true, cancelable: true, pointerType: 'touch' }
      menu.dispatchEvent(new PointerEvent('contextmenu', init))
    })
    // Sliding on to the menu is no swipe.
    await finger.slide(-120, 30)
    await finger.up()
    await expect(story.getByRole('img', { name: 'Bookmarked' })).toHaveCount(0)
    await page.getByRole('menuitem', { name: 'Bookmark' }).tap()
    await expect(story.getByRole('img', { name: 'Bookmarked' })).toBeVisible()
    await expect(page).toHaveURL(/home$/)
    // TalkBack and a keyboard ask for the menu without a finger on the screen.
    await story.focus()
    await page.keyboard.press('Shift+F10')
    await expect(page.getByRole('menuitem', { name: 'Remove the bookmark' })).toBeVisible()
  })

  test('opens an article after a short tap, also while the phone is busy', async ({ page }) => {
    await page.goto('/#/home')
    const story = page.locator('.home .story').first()
    await story.evaluate(async (box) => {
      const link = box.querySelector('a') ?? box
      const init = { bubbles: true, cancelable: true, isPrimary: true, pointerType: 'touch' }
      const down = new PointerEvent('pointerdown', init)
      const up = new PointerEvent('pointerup', init)
      Object.defineProperty(up, 'timeStamp', { value: down.timeStamp + 60 })
      link.dispatchEvent(down)
      // The news that the finger has left comes after everything that waits already.
      const isOver = new Promise((done) => setTimeout(done, 480))
      while (performance.now() < down.timeStamp + 700);
      await isOver
      link.dispatchEvent(up)
      link.click()
    })
    await expect(page.locator('.reader-text')).toBeVisible()
    await expect(page.locator('.menu[open]')).toHaveCount(0)
  })

  test('Enter after the name of a folder leads to its feeds, and not to the X', async ({
    page,
  }) => {
    await page.goto('/#/feeds')
    await page.getByRole('button', { name: 'New folder' }).first().tap()
    await page.getByLabel('Name').fill('Garden')
    await page.getByLabel('Name').press('Enter')
    const window = page.getByRole('dialog', { name: 'Garden' })
    await expect(window).toBeVisible()
    await page.waitForTimeout(300)
    await expect(window.getByRole('button', { name: 'Close' })).not.toBeFocused()
    await page.keyboard.press('Enter')
    await expect(window).toBeVisible()
  })

  test('goes back in time in Archive, and only scrolls when the finger moves up', async ({
    page,
  }) => {
    await page.goto('/#/settings/appearance')
    await page.getByText('Archive', { exact: true }).tap()
    await page.goto('/#/home')
    const bar = page.getByRole('slider', { name: 'Go back in time' })
    const finger = await fingerOn(page, bar)
    await finger.down()
    await finger.slide(10, -200)
    // A finger that leaves at once can throw the page on, away from below the next one.
    await page.waitForTimeout(150)
    await finger.up()
    await expect
      .poll(() => page.locator('.home').evaluate((box) => box.scrollTop))
      .toBeGreaterThan(50)
    await expect(bar).toHaveAttribute('aria-valuenow', '0')
    await (await fingerOn(page, bar)).swipe(90, 10)
    await expect(bar).not.toHaveAttribute('aria-valuenow', '0')
  })

  test('goes from the front page to everything unread, and Home remembers it', async ({ page }) => {
    await page.goto('/#/home')
    const choices = page.getByRole('navigation', { name: 'What to show' })
    const tabs = page.getByRole('navigation', { name: 'Main' })
    await choices.getByRole('link', { name: /^Unread/ }).tap()
    const row = page.locator('.list .row').nth(1)
    const finger = await fingerOn(page, row)
    await finger.swipe(-120)
    await expect(row.getByRole('img', { name: 'Bookmarked' })).toBeVisible()

    // The logo takes the place of the way back, and a second tap there does not count.
    await row.tap()
    const { x = 0, y = 0 } = (await page.getByRole('button', { name: 'Back' }).boundingBox()) ?? {}
    await page.touchscreen.tap(x + 20, y + 20)
    await page.waitForTimeout(80)
    await page.touchscreen.tap(x + 20, y + 20)
    await expect(page).toHaveURL(/unread$/)

    await tabs.getByRole('link', { name: 'Bookmarks' }).tap()
    await expect(page).toHaveURL(/bookmarks$/)
    await tabs.getByRole('link', { name: 'Home' }).tap()
    await expect(page).toHaveURL(/unread$/)
    await tabs.getByRole('link', { name: 'Home' }).tap()
    await expect(page).toHaveURL(/home$/)
  })

  test('a list stands as before after an article and the page of its feed', async ({ page }) => {
    await page.goto('/#/unread')
    const row = page.locator('.list .row').nth(8)
    await row.scrollIntoViewIfNeeded()
    const place = () => row.evaluate((it) => Math.round(it.getBoundingClientRect().top))
    // In the upper half, because the last row on the screen would be there after a small step as well.
    await page.locator('.list > .pane-scroll').evaluate((box) => box.scrollBy(0, 200))
    await expect.poll(place).toBeLessThan(500)
    const before = await place()
    // When something is in the way for a moment, Playwright would scroll the row to another place and try again.
    await row.tap({ scroll: 'none' })
    await page.locator('.reader a[href^="#/feed/"]').tap()
    await expect(page).toHaveURL(/#\/feed\/\w+$/)
    await page.goBack()
    await expect(page.locator('.reader-title')).toBeVisible()
    await page.goBack()
    // A box keeps whole pixels, and the row may lie between two of them. That depends on where a new day begins above it.
    await expect.poll(async () => Math.abs((await place()) - before)).toBeLessThanOrEqual(1)
  })

  test('the bar at the bottom is always there, and leads to where someone was', async ({
    page,
  }) => {
    const tab = (name: string) =>
      page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name })
    const depth = (box: Locator) => expect.poll(() => box.evaluate((it) => it.scrollTop))
    const [home, feeds, reader] = [
      page.locator('.home'),
      page.locator('#main .page'),
      page.locator('.reader'),
    ]
    await page.goto('/#/home')
    const story = home.getByRole('link', { name: /Flamingos return/ }).first()
    await story.scrollIntoViewIfNeeded()
    const place = () => story.evaluate((it) => Math.round(it.getBoundingClientRect().top))
    const before = await place()
    // A box keeps whole pixels, and the story may lie between two of them.
    const isBack = () =>
      expect.poll(async () => Math.abs((await place()) - before)).toBeLessThanOrEqual(1)
    await tab('Feeds').tap()
    await feeds.evaluate((box) => box.scrollTo(0, 200))
    await tab('Home').tap()
    await isBack()

    // An open article is a place, too. A second try to tap must not scroll Home, see above.
    await story.tap({ scroll: 'none' })
    await expect
      .poll(() =>
        reader.evaluate((box) => {
          box.scrollTo(0, 60)
          return box.scrollTop
        }),
      )
      .toBe(60)
    await tab('Feeds').tap()
    await depth(feeds).toBe(200)
    await tab('Home').tap()
    await depth(reader).toBe(60)

    // The same name leads out step by step: from the assistant, from the article, and then to the top.
    await page.getByRole('button', { name: 'Ask the assistant' }).tap()
    await expect(page.getByRole('complementary', { name: 'Assistant' })).toBeVisible()
    await tab('Home').tap()
    await expect(page.getByRole('complementary', { name: 'Assistant' })).toBeHidden()
    await expect(reader).toBeVisible()
    await tab('Home').tap()
    await isBack()
    await tab('Home').tap()
    await depth(home).toBe(0)
  })

  test.describe('in the Android app', () => {
    test.use({ contextOptions: { reducedMotion: 'no-preference' } })

    test.beforeEach(({ page }) =>
      page.addInitScript(() => {
        const shell = { insets: () => '0 0 0 0', takePath: () => '', bars() {}, ready() {} }
        Object.assign(window, { FlugpostShell: shell })
      }),
    )

    test('opens an article over its page, and takes it away again', async ({ page }) => {
      await page.goto('/#/home')
      const home = page.locator('.home')
      const source = home.locator('.cite').first()
      await expect(source).toBeVisible()
      await home.evaluate((box) => {
        // The airship floats for a minute.
        const isLong = ({ effect }: Animation) =>
          Number(effect?.getComputedTiming().endTime) > 10_000
        const motions = box.getAnimations({ subtree: true })
        for (const it of motions) if (it.timeline === document.timeline && !isLong(it)) it.finish()
      })
      const story = home.getByRole('link', { name: /Flamingos return/ }).first()
      const place = (link: Locator) =>
        link.evaluate((it) => Math.round(it.getBoundingClientRect().top))
      /** Rows get their height when they are drawn, so the page moves for a few more frames after a jump. */
      const rest = (link: Locator) =>
        link.evaluate(async (it) => {
          for (let still = 0, last = Number.NaN; still < 5; ) {
            await new Promise(requestAnimationFrame)
            const { top } = it.getBoundingClientRect()
            still = top === last ? still + 1 : 0
            last = top
          }
        })
      const hasMoved = () => page.waitForFunction(() => !document.querySelector('[data-glide]'))
      const goThereAndBack = async (link: Locator) => {
        await rest(link)
        const before = await place(link)
        await link.dispatchEvent('click')
        await expect(page.locator('.reader-title')).toBeVisible()
        await hasMoved()
        await expect(home).toBeHidden()
        await page.goBack()
        // While it moves, parts of both pages are there. Nothing of the old one may stay.
        await hasMoved()
        await expect(page.locator('.article, [data-glide], .leaving, .flight')).toHaveCount(0)
        await expect(link).toBeInViewport()
        expect(await place(link)).toBe(before)
      }
      // The summary names stories that stand further down. Whoever comes back is still at the summary.
      await source.scrollIntoViewIfNeeded()
      await goThereAndBack(source)
      await story.scrollIntoViewIfNeeded()
      await goThereAndBack(story)
      await expect(story.locator('.photo')).toBeVisible()

      // An article that closes stays as it is, also when an earlier visit ended further down.
      const reader = page.locator('.main .reader')
      const visit = async (top: number) => {
        // The page that comes does not cover the bar at the bottom.
        const isBarFree = await story.evaluate(async (it) => {
          let isFree = true
          it.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
          do {
            await new Promise(requestAnimationFrame)
            const over = document.elementFromPoint(innerWidth / 2, innerHeight - 8)
            isFree &&= over?.closest('.tabs') != null
          } while (document.querySelector('[data-glide]'))
          return isFree
        })
        expect(isBarFree).toBe(true)
        await expect(home).toBeHidden()
        await reader.evaluate((box, y) => box.scrollTo(0, y), top)
        await expect.poll(() => reader.evaluate((box) => box.scrollTop)).toBe(top)
        const places = await page.evaluate(async () => {
          const seen = new Set<number>()
          history.back()
          while (!seen.size || document.querySelector('.leaving')) {
            await new Promise(requestAnimationFrame)
            const box = document.querySelector('.leaving .reader')
            if (box) seen.add(box.scrollTop)
          }
          return [...seen]
        })
        expect(places).toEqual([top])
      }
      await visit(30)
      await visit(0)
    })

    test('lets the airship fly into an article and back', async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/#/home')
      await expect(page.locator('.home .airship')).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
      /** How far the board in flight is away from the one of the page, at the start and at the end of its way. */
      const fly = (step: 'open' | 'back') =>
        page.evaluate(async (step) => {
          const board = (page: string) =>
            document.querySelector(`${page} .ship-board:not(.ship-glow)`)?.getBoundingClientRect()
          const ways: number[] = []
          if (step === 'open') document.querySelector<HTMLElement>('.deck-lead a')?.click()
          else history.back()
          for (let hasBegun = false, isOver = false; !isOver; ) {
            await new Promise(requestAnimationFrame)
            const isMoving = 'glide' in document.documentElement.dataset
            isOver = hasBegun && !isMoving
            hasBegun ||= isMoving
            const flying = board('.flight')
            const goal = board(step === 'open' ? '.article' : '.home')
            if (flying && goal) ways.push(Math.abs(flying.width - goal.width))
          }
          return [ways[0], ways.at(-1)]
        }, step)
      for (const step of ['open', 'back'] as const) {
        const [first, last] = await fly(step)
        expect(first).toBeGreaterThan(100)
        expect(last).toBeLessThan(2)
        await expect(page.locator('.flight')).toHaveCount(0)
      }
    })
  })

  test('compares the AI version with the original, and keeps the place', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 480 })
    await page.goto('/#/unread')
    await page.getByRole('link', { name: /Kyoto limits visitors/ }).tap()
    const button = page.getByRole('button', { name: 'Compare with the original' })
    const paragraph = page.getByText('The city wants to relieve its buses')
    const original = page.getByText('昨年の紅葉の季節')
    await paragraph.evaluate((it) => it.scrollIntoView())
    const top = async () => (await paragraph.boundingBox())?.y ?? 0
    const before = await top()
    // The browser scrolls by whole pixels, and a line may begin between two of them.
    const moved = async () => Math.abs((await top()) - before)
    await button.tap()
    await expect(original).toBeInViewport()
    expect(await moved()).toBeLessThan(1)
    await button.tap()
    await expect(original).toBeHidden()
    expect(await moved()).toBeLessThan(1)
  })

  test('keeps the place also where the original stands within the AI version', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 480 })
    await page.goto('/#/unread')
    await page.getByRole('link', { name: /Night trains return/ }).tap()
    await page.getByRole('button', { name: 'Rewrite with AI' }).tap()
    await page.getByRole('menuitem', { name: 'Shorter' }).tap()
    const paragraph = page.locator('.reader p', { hasText: 'The railways bought 78 used' })
    const gone = page.locator('.reader s', { hasText: 'in two workshops' })
    const button = page.getByRole('button', { name: 'Compare with the original' })
    await expect(button).toBeVisible()
    // People read in the upper half of the screen.
    await paragraph.evaluate((it) => {
      const box = it.closest('.reader') as Element
      const third = box.getBoundingClientRect().top + box.clientHeight / 3
      box.scrollTop += it.getBoundingClientRect().top - third + 10
    })
    const top = async () => (await paragraph.boundingBox())?.y ?? 0
    const before = await top()
    await button.tap()
    await expect(gone).toBeInViewport()
    expect(Math.abs((await top()) - before)).toBeLessThan(1)
    await button.tap()
    await expect(gone).toBeHidden()
    expect(Math.abs((await top()) - before)).toBeLessThan(1)
  })

  test('changes between the summary by an AI and the original', async ({ page }) => {
    await page.goto('/#/search/hospital')
    await page.getByRole('link', { name: /Hospital was back/ }).tap()
    const text = page.locator('.reader')
    await expect(text).toContainText('a drill twice a year')
    // The original comes below the summary, which stays where it is.
    const place = () => text.getByText('a drill twice a year').boundingBox()
    const before = await place()
    await page.getByRole('button', { name: 'Show the changes' }).tap()
    await expect(page.getByRole('group', { name: 'Original' })).toContainText('An attack locked')
    expect((await place())?.y).toBe(before?.y)
    await page.getByRole('button', { name: 'Use the original' }).tap()
    await page.getByRole('button', { name: 'Hide the changes' }).tap()
    await expect(text).not.toContainText('a drill twice a year')
    await page.getByRole('button', { name: 'Use the AI summary' }).tap()
    await expect(text).toContainText('a drill twice a year')
  })

  test('keeps the line that someone reads when the phone is turned', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 480 })
    await page.goto('/#/unread')
    await page.getByRole('link', { name: /Night trains return/ }).tap()
    const paragraph = page.getByText('The railways bought 78 used')
    await paragraph.evaluate((it) => it.scrollIntoView())
    await remembered(page)
    await page.setViewportSize({ width: 915, height: 412 })
    await expect(paragraph).toBeInViewport({ ratio: 1 })
  })

  test('the end of a page can be reached above the bar that reads aloud, however high that is', async ({
    page,
  }) => {
    // The Chrome of a test has no voices. This one begins and never ends.
    await page.addInitScript(() => {
      const voice = { lang: 'en-GB', localService: true } as SpeechSynthesisVoice
      speechSynthesis.getVoices = () => [voice]
      speechSynthesis.speak = () => {}
      Object.assign(globalThis, { SpeechSynthesisUtterance: class {} })
    })
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto('/#/unread')
    await page.getByRole('link', { name: /Night trains return/ }).tap()
    await page.getByRole('button', { name: 'More' }).tap()
    await page.getByRole('menuitem', { name: 'Read aloud' }).tap()
    const bar = page.getByRole('region', { name: 'Reading aloud' })
    await expect(bar).toBeVisible()
    const isFree = (page: Element, line: string) => {
      page.scrollTop = page.scrollHeight
      const last = [...page.querySelectorAll(line)].at(-1)
      const bar = document.querySelector('.speech')
      if (!last || !bar) return false
      return last.getBoundingClientRect().bottom < bar.getBoundingClientRect().top
    }
    await page.goto('/#/home')
    const home = page.locator('.home')
    // More articles come at the end, until there are no more.
    let count = 0
    const isComplete = async () => {
      const before = count
      count = await home.evaluate((home) => {
        home.scrollTop = home.scrollHeight
        return home.querySelectorAll('.row').length
      })
      return count > 0 && count === before
    }
    await expect.poll(isComplete, { intervals: [300] }).toBe(true)
    const settings = page.locator('.settings .article > .pane-scroll')
    for (const size of ['16px', '32px']) {
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = size
      }, size)
      await page.goto('/#/home')
      await expect.poll(() => home.evaluate(isFree, '.latest .row .meta')).toBe(true)
      await page.goto('/#/settings/demo')
      await expect.poll(() => settings.evaluate(isFree, 'button')).toBe(true)
    }
  })

  test('shows what a website has changed in an article since it was read', async ({ page }) => {
    await page.goto('/#/all')
    await page.getByRole('link', { name: /Fake updates.*Edited/ }).tap()
    await page.getByRole('button', { name: 'Edited since you read it' }).tap()
    await expect(page.locator('.reader mark')).toHaveText(['are still', 'were', 'for nine hours'])
    await page.getByText('Older', { exact: true }).tap()
    await expect(page.getByText('It is not known yet')).toBeVisible()
    await page.getByText('Current', { exact: true }).tap()
    await expect(page.getByText('It is not known yet')).toBeHidden()
  })

  test('keeps an article as wide as the screen', async ({ page }) => {
    await page.goto('/#/unread')
    await page.getByRole('link', { name: /Linux update costs/ }).tap()
    const isTooWide = (box: Element) => box.scrollWidth > box.clientWidth
    // The code scrolls in its own box, and nothing around it does.
    expect(await page.locator('.reader pre').evaluate(isTooWide)).toBe(true)
    expect(await page.locator('.reader').evaluate(isTooWide)).toBe(false)

    // A picture that came inside of an email leads to a file. A tap shows the picture, and asks for no file.
    const asked: string[] = []
    page.on('request', (request) => asked.push(request.url()))
    await page.locator('.reader .prose').evaluate((text) => {
      const gif = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
      text.innerHTML = `<a href="https://t.example/x.png"><img src="${gif}" width="200" height="200"></a>`
    })
    await page.locator('.reader .prose img').tap()
    await expect(page.locator('dialog.large img')).toBeVisible()
    expect(asked.filter((url) => url.includes('t.example'))).toEqual([])
  })
})
