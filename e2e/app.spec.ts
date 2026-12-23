import { expect, type Page, test as base } from '@playwright/test'

/** Every flow also fails when the page logs an error. */
const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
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

test('the assistant changes a setting only after a yes', async ({ page }) => {
  await page.goto('/#/chat')
  await page.getByRole('textbox').fill('Make the app dark')
  await page.keyboard.press('Enter')
  const yes = page.getByRole('button', { name: 'Yes, do it' })
  await expect(yes).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'light')
  await yes.click()
  await expect(page.getByText('Done, the appearance is changed.')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark')
})

for (const theme of ['Altitude', 'Night market', 'Airship', 'Station', 'Archive'])
  test(`${theme} opens in light and dark`, async ({ page }) => {
    await page.goto('/#/settings/appearance')
    await page.getByText(theme, { exact: true }).click()
    for (const mode of ['Dark', 'Light']) {
      await page.goto('/#/settings/appearance')
      await page.getByText(mode, { exact: true }).click()
      await page.getByRole('link', { name: 'Home' }).click()
      await expect(page.getByRole('link', { name: /Night trains return/ }).first()).toBeVisible()
    }
  })
