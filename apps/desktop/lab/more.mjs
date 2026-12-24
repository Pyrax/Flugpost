// Goes through what Android does for the app: other apps, notifications, files, voices, and the update of the old app.
import { existsSync, writeFileSync } from 'node:fs'
import {
  adb,
  app,
  ask,
  back,
  check,
  connect,
  fill,
  finish,
  go,
  log,
  open,
  out,
  shell,
  sleep,
  snap,
  step,
  tap,
  until,
  use,
} from './device.mjs'

const main = `${app}/.MainActivity`
/** What Android itself shows, such as its question about notifications. */
const screen = () => {
  shell('uiautomator dump /sdcard/screen.xml', 40_000)
  return adb(['exec-out', 'cat', '/sdcard/screen.xml'])
}
const spots = (pattern) =>
  [...screen().matchAll(/<node [^>]*>/g)]
    .map(([node]) => ({
      words: `${node.match(/ text="([^"]*)"/)?.[1]}|${node.match(/content-desc="([^"]*)"/)?.[1]}|${node.match(/resource-id="([^"]*)"/)?.[1]}`,
      box: node
        .match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
        ?.slice(1)
        .map(Number),
    }))
    .filter(({ words, box }) => box && pattern.test(words))
const size = () => {
  const [width, height] = shell('wm size')
    .match(/(\d+)x(\d+)/)
    .slice(1)
    .map(Number)
  return { width, height }
}
const words = () =>
  spots(/^[^|]+\|/)
    .map(({ words }) => words.split('|')[0])
    .join(' / ')
    .slice(0, 900)
const press = async (pattern, times = 12) => {
  for (let attempt = 0; attempt < times; attempt++) {
    const [spot] = spots(pattern)
    if (spot) {
      const [left, top, right, bottom] = spot.box
      log('press', spot.words)
      shell(`input tap ${(left + right) / 2} ${(top + bottom) / 2}`)
      await sleep(1200)
      return
    }
    await sleep(700)
  }
  throw new Error(`Android shows nothing like ${pattern}`)
}

fill()
await step('opens with news', async () => {
  await open()
  await until(() => Boolean(document.querySelector('.home a')))
  log(
    shell(`dumpsys package ${app} | grep -E "versionCode|versionName|targetSdk" | tr -s ' \n' ' '`),
  )
})
await step('a website shared by another app is added', async () => {
  shell(
    `am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "Look at this: http://10.0.2.2:8082/." -n ${main}`,
  )
  await until(() => document.querySelector('.main')?.textContent.includes('Harbour Times'))
  await snap('m1-shared', 500)
  await tap('button', 'Open')
  await until(() => location.hash.startsWith('#/feed/'))
  back()
  await sleep(1000)
  log('after going back', await ask(() => location.hash))
})
await step('a shared website also starts the app', async () => {
  shell(`am force-stop ${app}`)
  shell(`am start -a android.intent.action.VIEW -d "feed:http://10.0.2.2:8081/feed.xml" -n ${main}`)
  await sleep(4000)
  await connect()
  await until(() => location.hash.startsWith('#/feed'))
  await snap('m2-feed', 4000)
  log(
    await ask(() => [
      location.hash,
      document.querySelector('form input')?.value,
      document.querySelector('.text-alert')?.textContent,
    ]),
  )
})
await step('the code of a server opens its dialog', async () => {
  shell(
    `am start -a android.intent.action.VIEW -d "flugpost://connect?url=https%3A%2F%2Fnews.example.org&key=one%20two" -n ${main}`,
  )
  await until(() => Boolean(document.querySelector('dialog[open] input')))
  log(
    await ask(() => [...document.querySelectorAll('dialog[open] input')].map(({ value }) => value)),
  )
  await snap('m3-server', 1500)
  back()
  await until(() => !document.querySelector('dialog[open]'))
})
await step('asks before it notifies', async () => {
  await go('#/settings/notifications')
  await until(() => Boolean(document.querySelector('.settings-section')))
  await snap('m4-notices', 1000)
  await tap('button', 'Allow')
  await sleep(1500)
  await snap('m5-question')
  await press(/^Allow\|/)
  await until(() =>
    [...document.querySelectorAll('button')].some(
      ({ textContent }) => textContent === 'Send a test',
    ),
  )
  await tap('button', 'Send a test')
  await sleep(2000)
  const shown = shell('dumpsys notification --noredact | grep -E "pkg=io.github|android.title="')
  log(shown.slice(0, 600))
  check(/Flugpost/.test(shown), 'there is no notification')
  shell('cmd statusbar expand-notifications')
  await snap('m6-notification', 1500)
  shell('cmd statusbar collapse')
  await sleep(800)
  log(
    shell('dumpsys notification | grep -A3 "NotificationChannel{" | grep -A1 flugpost').slice(
      0,
      400,
    ),
  )
})
await step('a notification leads to its place', async () => {
  shell(`am force-stop ${app}`)
  shell(`am start -n ${main} --es path "#/bookmarks"`)
  await sleep(4000)
  await connect()
  await until(() => location.hash === '#/bookmarks')
  await snap('m7-place', 4000)
  back()
  await until(() => location.hash.length < 3)
})
await step('reads aloud', async () => {
  await go('#/unread')
  await until(() => Boolean(document.querySelector('.list a[href*="unread/"]')))
  await sleep(2000)
  await tap('.list a[href*="unread/"]')
  await until(() => Boolean(document.querySelector('.reader-text')))
  log('voices', shell('dumpsys texttospeech | head -5'), shell('pm list packages tts'))
  await sleep(1500)
  await tap('.reader-tools button[aria-label="More"]')
  await sleep(800)
  await snap('m8-menu')
  await tap('[role="menuitem"]', 'Read aloud')
  await sleep(4000)
  await snap('m9-listening')
  log(
    'bar',
    await ask(() => document.querySelector('.speech, [class*="speech"]')?.textContent ?? 'no bar'),
    'message',
    await ask(() => document.querySelector('.toast, [class*="toast"]')?.textContent ?? 'none'),
  )
  log(shell('dumpsys audio | grep -iE "tts|flugpost" | head -5'))
})
await step('saves the feeds as a file and reads it back', async () => {
  await go('#/feeds')
  await until(() => Boolean(document.querySelector('.feed-row')))
  await tap('.page button[aria-label="Import and export"]')
  await sleep(1000)
  await snap('m10-menu')
  await tap('[role="menuitem"]', 'Export')
  await sleep(3000)
  await snap('m11-save')
  await press(/^SAVE\|/i)
  await sleep(2500)
  const files = shell('find /sdcard/ -name "*.opml" -size +0')
  log('saved', files)
  check(files.includes('.opml'), 'there is no file')
  await tap('.page button[aria-label="Import and export"]')
  await sleep(1000)
  await tap('[role="menuitem"]', 'Import')
  await sleep(3000)
  await snap('m12-open')
  await press(/^flugpost-feeds/)
  await sleep(4000)
  await snap('m13-imported')
})
await step('writes Markdown into a folder', async () => {
  shell('mkdir -p /sdcard/Documents/Vault')
  await go('#/settings/markdown')
  await tap('.settings-section button', 'Choose')
  await sleep(3000)
  await snap('m14-folder')
  if (spots(/^Documents\|/).length > 0) await press(/^Documents\|/)
  if (spots(/^Vault\|/).length > 0) await press(/^Vault\|/)
  await press(/USE THIS FOLDER/i)
  await press(/^ALLOW\|/i)
  await until(() =>
    /Vault|Documents/.test(document.querySelector('.settings-section')?.textContent),
  )
  await snap('m15-chosen', 1000)
  await go('#/unread')
  await tap('.list a[href*="unread/"]')
  await until(() => Boolean(document.querySelector('.reader-text')))
  await tap('.reader-tools button', 'Bookmark')
  let files = ''
  for (let turn = 0; turn < 20 && !files.includes('Articles/'); turn++) {
    await sleep(3000)
    files = shell('find /sdcard/Documents/ -type f')
  }
  log('files', files)
  check(files.includes('.md'), 'no file was written')
})
await step('an article goes to other apps', async () => {
  await tap('.reader-tools button[aria-label="More"]')
  await sleep(1000)
  await tap('[role="menuitem"]', 'Share')
  await sleep(2500)
  await snap('m16-share')
  const front = shell('dumpsys activity activities | grep -E "ResumedActivity" | head -1')
  log(front)
  check(/Chooser|Resolver|intentresolver/i.test(front), 'the list of apps did not open')
  back()
  await sleep(800)
})
const shownNotes = () =>
  shell('dumpsys notification --noredact')
    .split('NotificationRecord(')
    .filter((part) => part.includes(`pkg=${app}`))
    .map((part) => part.match(/android\.title=\S+ \(([^)]*)\)/)?.[1])
await step('looks for news while Android keeps the app', async () => {
  shell(`am force-stop ${app}`)
  shell(`am start -W -n ${main} --ez refresh true`)
  await sleep(6000)
  shell('input keyevent 3')
  await sleep(40_000)
  const work = adb(['logcat', '-d', '-s', 'WM-WorkerWrapper']).trim().split('\n').slice(-3)
  log(work)
  check(
    work.some((line) => line.includes('SUCCESS')),
    'no work was done',
  )
})
await step('looks for news while the app is closed', async () => {
  shell(`am force-stop ${app}`)
  adb(['logcat', '-c'])
  shell(`am start -W -n ${main} --ez refresh true`)
  await sleep(2500)
  shell('input keyevent 3')
  await sleep(4000)
  // A new database, so that there is something to tell about.
  fill('kill')
  shell(`rm -rf "/data/data/${app}/app_webview/Default/Local Storage"`)
  log('closed', shell(`pidof ${app}`) || 'yes')
  await sleep(45_000)
  const work = adb(['logcat', '-d'])
    .split('\n')
    .filter((line) => /WM-Worker|Flugpost|CONSOLE|AndroidRuntime/.test(line))
  log(work.slice(-12))
  log('notifications', shownNotes())
  shell('cmd statusbar expand-notifications')
  await snap('b1-background', 1500)
  shell('cmd statusbar collapse')
  check(
    work.some((line) => line.includes('SUCCESS')),
    'no work was done',
  )
  check(
    shownNotes().some((title) => title && title !== 'Flugpost'),
    'nothing was told',
  )
})
await step('that notification opens its article', async () => {
  shell('cmd statusbar expand-notifications')
  await sleep(1500)
  const title = shownNotes().find((title) => title && title !== 'Flugpost') ?? 'nothing'
  await press(new RegExp(title.replace(/[^\p{L}\d ]/gu, '.').slice(0, 25), 'u'))
  await sleep(4000)
  await connect()
  await until(() => Boolean(document.querySelector('.reader-text')))
  log(await ask(() => location.hash))
  await snap('b2-article', 2500)
  back()
  await sleep(1500)
  log('after going back', await ask(() => location.hash))
})
await step('larger text of Android', async () => {
  shell('settings put system font_scale 1.3')
  await sleep(1500)
  await open()
  await until(() => Boolean(document.querySelector('.home a')))
  await snap('m17-large', 2500)
  shell('settings put system font_scale 1.0')
})
await step('Android makes the window anew', async () => {
  // Another shape for the buttons changes the pictures of Android, and no app can keep its window then.
  await go('#/bookmarks')
  const before = shell(`pidof ${app}`)
  shell('cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton')
  await sleep(6000)
  shell('cmd overlay disable com.android.internal.systemui.navbar.threebutton')
  await sleep(8000)
  await snap('w1-anew')
  log('process', before, shell(`pidof ${app}`))
  await connect()
  await until(() => Boolean(document.querySelector('.app a')))
  log(
    await ask(() => [
      location.hash,
      document.documentElement.style.getPropertyValue('--inset-top'),
    ]),
  )
  await go('#/unread')
  await until(() => Boolean(document.querySelector('.list a[href*="unread/"]')))
  shell('settings put secure font_weight_adjustment 300')
  await sleep(3000)
  await snap('w2-bold')
  check(await ask(() => location.hash === '#/unread'), 'bold text started the page again')
  shell('settings put secure font_weight_adjustment 0')
  back()
  await sleep(1000)
  back()
  await sleep(1500)
  check(
    !/flugpost/.test(shell('dumpsys activity activities | grep -E "ResumedActivity" | head -1')),
    'the back button did not leave the app',
  )
})
await step('what the person sees is not told as well', async () => {
  shell(`am force-stop ${app}`)
  fill()
  shell(`rm -rf "/data/data/${app}/app_webview/Default/Local Storage"`)
  await open()
  await until(() => Boolean(document.querySelector('.home a')))
  await sleep(5000)
  log('notifications', shownNotes())
  check(!shownNotes().some((title) => title && title !== 'Flugpost'), 'it told about something')
})
const old = process.env.LYNX
if (old && existsSync(old)) {
  await step('the old app writes everything into a file', async () => {
    log(shell(`pm uninstall ${app}`))
    log('old app', adb(['install', old], 180_000).trim())
    shell(`am start -W -n ${main}`, 60_000)
    await sleep(12_000)
    fill()
    shell(`am start -W -n ${main}`, 60_000)
    await sleep(12_000)
    await snap('n1-old')
    const { width, height } = size()
    shell(`input tap ${width * 0.926} ${height * 0.0908}`)
    await sleep(2500)
    await snap('n2-settings')
    log('words', words())
    const isThere = () => spots(/^(Import and export|Data|Your data)\|/).length > 0
    for (let turn = 0; turn < 5 && !isThere(); turn++) {
      shell(`input swipe 500 ${height * 0.75} 500 ${height * 0.35} 400`)
      await sleep(1500)
    }
    await snap('n3-settings')
    log('words', words())
    await press(/^(Import and export|Data|Your data)\|/)
    await sleep(1500)
    await snap('n4-data')
    await press(/^Export everything\|/)
    await sleep(3000)
    await snap('n5-save')
    await press(/^SAVE\|/i)
    await sleep(3000)
    const file = shell('find /sdcard/ -name "*.json" -size +0')
    log('file', file, shell(`head -c 300 "${file.split('\n')[0]}"`))
    check(file.includes('.json'), 'there is no file')
    adb(['pull', file.split('\n')[0], `${out}/everything.json`])
  })
  await step('the new app lives beside it and takes that file', async () => {
    use('io.github.pyrax.flugpost.tauri')
    log('beside', adb(['install', '-r', process.env.BESIDE], 180_000).trim())
    log(shell('pm list packages flugpost'))
    await open()
    await until(() => Boolean(document.querySelector('.page-inner button')))
    await snap('n6-new')
    await go('#/settings/data')
    await until(() => Boolean(document.querySelector('.settings-section')))
    const buttons = () =>
      [...document.querySelectorAll('.settings-section button')].map(
        ({ textContent }) => textContent,
      )
    log(await ask(buttons))
    const spot = await ask(() => {
      const button = [...document.querySelectorAll('.settings-section button')]
        .filter(({ textContent }) => textContent.trim() === 'Import')
        .at(-1)
      button.scrollIntoView({ block: 'center' })
      const { left, top, width, height } = button.getBoundingClientRect()
      return [left + width / 2, top + height / 2].map((at) => Math.round(at * devicePixelRatio))
    })
    shell(`input tap ${spot.join(' ')}`)
    await sleep(3500)
    await snap('n8-choose')
    await press(/^flugpost[^|]*\.json/)
    await sleep(3000)
    await snap('n9-asked')
    await tap('dialog[open] button', 'Import')
    await sleep(5000)
    await snap('n10-taken')
    await go('#/feeds')
    await until(() => Boolean(document.querySelector('.feed-row')))
    log('feeds', await ask(() => document.querySelectorAll('.feed-row').length))
    await go('#/bookmarks')
    await snap('n11-bookmarks', 2500)
  })
}
writeFileSync(`${out}/packages.txt`, shell('pm list packages flugpost'))
finish()
