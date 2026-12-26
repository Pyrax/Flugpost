import { expect, test } from '@playwright/test'

/** Filling the demo takes a while, so it is done once. All flows through it go on from there, each with its own copy. */
test('open the demo', async ({ page, context }, { project }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Open the demo' }).click()
  await expect(page.locator('.home .story').first()).toBeVisible()
  // The page saves it a moment later.
  const isSaved = () =>
    new Promise<boolean>((resolve) => {
      const opening = indexedDB.open('flugpost-demo')
      opening.onsuccess = () => {
        const counting = opening.result.transaction('values').objectStore('values').count('demo')
        counting.onsuccess = () => resolve(counting.result === 1)
        opening.result.close()
      }
    })
  await expect.poll(() => page.evaluate(isSaved)).toBe(true)
  await context.storageState({ path: project.metadata.demo, indexedDB: true })
})
