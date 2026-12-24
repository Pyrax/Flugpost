// Looks what the app says on a phone whose web view was never updated.
import { app, check, finish, log, shell, sleep, snap, step } from './device.mjs'

await step('says that the web view is too old', async () => {
  shell(`am start -W -n ${app}/.MainActivity`)
  await sleep(6000)
  await snap('o1-old')
  shell('uiautomator dump /sdcard/old.xml', 40_000)
  const words = shell('cat /sdcard/old.xml')
  log(words.match(/text="[^"]+"/g))
  check(words.includes('WebView is too old'), 'it says nothing')
  const [, x, y] = words.match(/text="OPEN THE STORE"[^>]*bounds="\[(\d+),(\d+)\]/i) ?? []
  check(x, 'there is no button')
  shell(`input tap ${Number(x) + 30} ${Number(y) + 30}`)
  await sleep(3000)
  await snap('o2-store')
  log(shell('dumpsys activity activities | grep -E "ResumedActivity" | head -1'))
  check(
    !/flugpost/.test(shell('dumpsys activity activities | grep -E "ResumedActivity" | head -1')),
    'it stayed',
  )
})
finish()
