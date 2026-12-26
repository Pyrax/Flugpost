// Goes through what Android does for the app: other apps, notifications, files, voices, and the update of the old app.
import { readFileSync, writeFileSync } from 'node:fs'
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
  seed,
  setPatience,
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
let answer = ''
const screen = () => {
  shell('rm -f /sdcard/screen.xml')
  answer = shell('uiautomator dump /sdcard/screen.xml 2>&1', 40_000)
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
  throw new Error(`Android shows nothing like ${pattern}, ${answer}`)
}

// The emulator has no network for a while after its start.
for (let i = 0; i < 30 && !shell('ping -c 1 -W 1 10.0.2.2 2>&1').includes('1 received'); i++)
  await sleep(1000)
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
  // A slow emulator may open them only now, and then the next back button would close them instead.
  do {
    shell('cmd statusbar collapse')
    await sleep(1500)
  } while (/NotificationShade/.test(shell('dumpsys window | grep mCurrentFocus')))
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
await step('a long press on the icon offers places', async () => {
  const known = shell('dumpsys shortcut | grep -oE "shortLabel=[^,]*" | sort -u')
  log(known)
  check(/Bookmarks/.test(known) && /Search/.test(known) && /Add a feed/.test(known), known)
  const before = shell(`pidof ${app}`)
  shell('input keyevent 3')
  await sleep(1500)
  // Android 17 may put the icon on the first page as a suggestion, and that one has only a part of the menu.
  let icon
  for (const [from, to, time] of [
    [1900, 500, 200],
    [1500, 200, 400],
    [2200, 300, 300],
  ]) {
    shell(`input swipe 540 ${from} 540 ${to} ${time}`)
    await sleep(2500)
    icon = spots(/^Flugpost/).find(() => spots(/^(Calendar|Files|Phone)/).length > 1)
    if (icon) break
  }
  await snap('m8-drawer')
  if (!icon) {
    log('the launcher does not show the icon')
    shell(`am start -n ${main}`)
    await sleep(2500)
    log('process before and after', before, shell(`pidof ${app}`))
    log('the page answers', await ask(() => document.visibilityState).catch(String))
    return connect()
  }
  const [left, top, right, bottom] = icon.box
  const middle = `${(left + right) / 2} ${(top + bottom) / 2}`
  shell(`input swipe ${middle} ${middle} 900`)
  await sleep(1500)
  await snap('m9-shortcuts')
  await press(/^Bookmarks/)
  await sleep(2500)
  await connect()
  await until(() => location.hash === '#/bookmarks')
  check(before === shell(`pidof ${app}`), 'the app started again')
  back()
  await until(() => location.hash.length < 3)
})
/** What the lock screen shows about the text that is read. */
const media = () =>
  shell('dumpsys media_session')
    .split(/\n(?= *\S+ io\.github)/)
    .find((part) => part.includes(`package=${app}`))
    ?.match(/state=PlaybackState \{state=(\w+)/)?.[1] ?? 'nothing'
/** An article with a podcast. Once it is read, no list of unread ones shows it. */
let radio = ''
await step('reads aloud', async () => {
  await go('#/unread')
  await until(() => Boolean(document.querySelector('.list a[href*="unread/"]')))
  await sleep(2000)
  await tap('.list a[href*="unread/"]', 'Night Radio')
  await until(() => Boolean(document.querySelector('.reader-text')))
  radio = await ask(() => location.hash)
  log('voices', shell('dumpsys texttospeech | head -5'), shell('pm list packages tts'))
  await sleep(1500)
  await tap('.reader-tools button[aria-label="More"]')
  await sleep(800)
  await snap('m8-menu')
  await tap('[role="menuitem"]', 'Read aloud')
  await until(() => Boolean(document.querySelector('.speech')))
  await sleep(4000)
  await snap('m9-listening')
  log(
    'bar',
    await ask(() => document.querySelector('.speech')?.textContent ?? 'no bar'),
    'message',
    await ask(() => document.querySelector('.toast')?.textContent ?? 'none'),
    media(),
  )
  check(media() === 'PLAYING', 'Android does not know that something is read')
})
const progress = () =>
  ask(() => ({
    at: Number.parseFloat(document.querySelector('.speech-progress')?.style.width ?? '-1'),
    button: document.querySelector('.speech button:nth-of-type(2)')?.getAttribute('aria-label'),
  }))
await step('goes on reading out of sight, with buttons in the notification', async () => {
  const before = await progress()
  shell('input keyevent 3')
  await sleep(15_000)
  log('before', before, 'out of sight', media())
  shell('cmd statusbar expand-notifications')
  await snap('m9-notification', 2500)
  shell('cmd statusbar collapse')
  check(media() === 'PLAYING', 'it stopped')
  log(shell('dumpsys audio | grep -iE "AudioHardening|muted" | grep -i "tts\\|flugpost" | tail -4'))
  shell('cmd media_session dispatch pause')
  await sleep(2500)
  check(media() === 'PAUSED', `after "pause" it is ${media()}`)
  const paused = await progress()
  shell('cmd media_session dispatch play')
  await sleep(4000)
  check(media() === 'PLAYING', `after "play" it is ${media()}`)
  shell(`am start -n ${main}`)
  await sleep(2500)
  const after = await progress()
  log('paused', paused, 'after', after)
  check(after.at > before.at && after.button === 'Pause', 'the page does not know how far it is')
  await snap('m9-back')
  shell('cmd media_session dispatch next')
  await sleep(2500)
  const further = await progress()
  log('the button for the next track', further, media())
  check(further.at > after.at && media() === 'PLAYING', 'that button did not go on')
  // Two quick presses of the only button of a cable.
  shell('input keyevent 79 79')
  await sleep(2500)
  log('two presses', await progress(), media())
  check(media() === 'PLAYING', 'two presses stopped it')
  await ask(() => {
    window.__TAURI_INTERNALS__.invoke('plugin:phone|sleep', { after: 1000 })
  })
  let waited = 0
  for (; media() !== 'PAUSED' && waited < 40; waited++) await sleep(1000)
  log('the timer ended it after', waited, media(), await progress())
  check(media() === 'PAUSED', 'the timer did nothing')
  await tap('.speech button[aria-label="Stop"]')
  await sleep(2000)
  check(media() === 'nothing', 'the notification stayed')
})
await step('a podcast goes on while the screen is off', async () => {
  const seen = () =>
    ask(() => {
      const sound = document.querySelector('.reader audio')
      return { at: sound?.currentTime, isPaused: sound?.paused, page: document.visibilityState }
    })
  await go('#/unread')
  await go(radio)
  await until(() => Boolean(document.querySelector('.reader audio')))
  // The rest of the article comes from its website and must not take the player away.
  await sleep(4000)
  await ask(() =>
    document
      .querySelector('.reader audio')
      .play()
      .then(() => true),
  )
  await sleep(3000)
  const before = await seen()
  log('before', before, media())
  await snap('m9-podcast')
  check(media() === 'PLAYING', 'Android does not know that something plays')
  shell('input keyevent 3')
  await sleep(8000)
  shell('input keyevent 223')
  await sleep(20_000)
  const hidden = await seen()
  log('out of sight', hidden, media())
  log(shell('dumpsys audio | grep -iE "AudioHardening|muted" | grep -i flugpost | tail -4'))
  check(hidden.at > before.at + 22, 'it stood still')
  shell('input keyevent 224')
  await snap('m9-podcast-lock', 2000)
  shell('cmd media_session dispatch pause')
  await sleep(2500)
  check(media() === 'PAUSED' && (await seen()).isPaused, `after "pause" it is ${media()}`)
  shell('cmd media_session dispatch play')
  await sleep(2500)
  check(media() === 'PLAYING' && !(await seen()).isPaused, `after "play" it is ${media()}`)
  shell('cmd media_session dispatch fast-forward')
  await sleep(2000)
  const on = await seen()
  log('30 seconds on', on)
  check(on.at > hidden.at + 30, 'it did not go on')
  shell('wm dismiss-keyguard')
  shell('cmd statusbar expand-notifications')
  await snap('m9-podcast-notification', 2500)
  shell('cmd statusbar collapse')
  shell(`am start -n ${main}`)
  await sleep(2500)
  back()
  await until(() => !document.querySelector('.reader audio'))
  await sleep(2000)
  check(media() === 'nothing', `without its article it is ${media()}`)
})
/** Android ends the app a while after someone has left it, and then they open it again. */
const endAndStart = async (seconds) => {
  shell('input keyevent 3')
  await sleep(seconds * 1000)
  shell(`for i in $(seq 20); do am kill ${app}; sleep 1; pidof ${app} || break; done`, 60_000)
  check(!shell(`pidof ${app}`), 'Android did not end it')
  shell(
    `am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${main}`,
    60_000,
  )
  await connect()
  await until(() => Boolean(document.querySelector('.app a')))
  await sleep(2500)
}
/** Where the page is, and how far down its list and its article are. */
const whereabouts = () =>
  ask(() => [
    location.hash,
    ...['.list > .pane-scroll', '.reader'].map((name) =>
      Math.round(document.querySelector(name)?.scrollTop ?? -1),
    ),
  ])
await step('comes back to the article after Android ended the app', async () => {
  await go('#/home')
  await go('#/unread')
  await until(() => document.querySelectorAll('.list a[href*="unread/"]').length > 8)
  await sleep(1000)
  await ask(() => {
    document.querySelector('.list > .pane-scroll').scrollTop = 500
  })
  await sleep(1000)
  const list = (await whereabouts())[1]
  await ask(() => {
    const isIn = (row) => row.getBoundingClientRect().top > innerHeight * 0.4
    ;[...document.querySelectorAll('.list a[href*="unread/"]')].find(isIn).click()
  })
  await until(() => Boolean(document.querySelector('.reader-text')))
  await sleep(1500)
  await ask(() => {
    document.querySelector('.reader').scrollTop = 300
  })
  await sleep(1500)
  const [place, , text] = await whereabouts()
  log('left', place, 'list', list, 'article', text)
  check(place.startsWith('#/unread/') && list > 100, 'the step did not get there')
  await endAndStart(8)
  const again = await whereabouts()
  await snap('m9-again')
  log('again', again)
  check(again[0] === place, 'another place')
  check(Math.abs(again[2] - text) < 40, 'another line of the article')
  back()
  await until(() => location.hash === '#/unread')
  await sleep(1500)
  const behind = await whereabouts()
  await snap('m9-list')
  log('its list', behind)
  check(Math.abs(behind[1] - list) < 80, 'another place in the list')
  // Whether that also works when it happens at once. Android itself waits longer.
  await go('#/bookmarks')
  await endAndStart(2)
  log('ended after two seconds on Bookmarks', await whereabouts())
  await go('#/unread')
  await tap('.list a[href*="unread/"]')
  await until(() => Boolean(document.querySelector('.reader-text')))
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
  // A busy emulator loses a tap now and then. The page alone does not tell, because the menu only goes once it is seen.
  const front = shell('dumpsys activity activities | grep -E "ResumedActivity" | head -1')
  if (!/documentsui|picker/i.test(front)) {
    log('LOST a tap')
    await tap('[role="menuitem"]', 'Import')
    await sleep(3000)
  }
  await snap('m12-open')
  await press(/^flugpost-feeds/)
  await sleep(4000)
  await snap('m13-imported')
})
await step('another app opens a list of feeds with this one', async () => {
  const [file] = shell('find /sdcard/ -name "*.opml" -size +0').split('\n')
  // The dot in the middle of the name is one that the patterns of Android stumble over.
  shell(`cp "${file.trim()}" /sdcard/Download/my.feeds.opml`)
  await go('#/bookmarks')
  // Now and then, Android does not tell its test tools what this app of its own shows.
  for (let attempt = 1; ; attempt++) {
    shell(
      'am start -a android.intent.action.VIEW -t vnd.android.document/root -d content://com.android.externalstorage.documents/root/primary',
    )
    await sleep(3000)
    await snap('m14-files')
    const isPressed = await press(/^Download\|/, 4).then(
      () => true,
      () => false,
    )
    if (isPressed) break
    log('AGAIN, the files of Android', spots(/./).length)
    check(attempt < 4, 'Android does not show its folders')
    back()
    await sleep(1500)
  }
  await sleep(1500)
  await press(/^my\.feeds/)
  await sleep(3000)
  const inFront = () => shell('dumpsys activity activities | grep -E "ResumedActivity" | head -1')
  // Some versions of Android have another app that takes such a file, so they ask.
  if (/ResolverActivity/.test(inFront())) {
    await snap('m14-asked')
    await press(/^Flugpost/)
    await sleep(1000)
    if (/ResolverActivity/.test(inFront())) await press(/^just once/i)
    await sleep(3000)
  }
  const front = inFront()
  log('in front', front)
  await snap('m15-opened')
  check(front.includes(app), 'the file did not lead to the app')
  log(await ask(() => [location.hash, document.querySelector('dialog[open]')?.textContent]))
  await until(() => document.querySelector('dialog[open]')?.textContent.length > 20)
  back()
  await sleep(1500)
  check(!(await ask(() => Boolean(document.querySelector('dialog[open]')))), 'the dialog stayed')
})
await step('a plugin asks for a file', async () => {
  shell(
    `echo '{"name":"shop","dependencies":{"express":"5.0.0","left-pad":"1.0.0"}}' > /sdcard/Download/package.json`,
  )
  await go('#/settings/plugins')
  await tap('button[aria-label="Add My software"]')
  await sleep(2500)
  await go('#/plugin/my-software')
  await sleep(2500)
  await snap('m13-plugin')
  await press(/^Add an SBOM file\|/i)
  await sleep(3000)
  await snap('m13-file')
  const front = shell('dumpsys activity activities | grep -E "ResumedActivity" | head -1')
  log(front)
  check(/documentsui|picker/i.test(front), 'nothing asked for the file')
  if (spots(/^package\.json\|/).length === 0) {
    log('the file is not in the list')
    return back()
  }
  await press(/^package\.json\|/)
  await sleep(3000)
  await snap('m13-names')
  check(spots(/2 names from/).length > 0, 'the plugin did not get the file')
})
await step('writes Markdown into a folder', async () => {
  // Written like the folder that Flugpost wants, but in small letters.
  shell('mkdir -p /sdcard/Documents/Vault/articles')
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
  for (let turn = 0; turn < 20 && !files.includes('.md'); turn++) {
    await sleep(3000)
    files = shell('find /sdcard/Documents/ -type f')
  }
  log('files', files)
  check(files.includes('.md'), 'no file was written')
  const folders = shell('ls /sdcard/Documents/Vault')
  check(folders.split(/\s+/).sort().join() === 'Summaries,articles', `there are: ${folders}`)
})
await step('an article goes to other apps', async () => {
  if (!(await ask(() => Boolean(document.querySelector('.reader-text'))))) {
    await go('#/unread')
    await tap('.list a[href*="unread/"]')
    await until(() => Boolean(document.querySelector('.reader-text')))
  }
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
await step('fills the whole screen, and the back button ends that', async () => {
  const place = await ask(() => location.hash)
  // Android explains the way back the first time, and that covers everything.
  shell('settings put secure immersive_mode_confirmations confirmed')
  await sleep(1000)
  await ask(() => document.querySelector('.reader-text').requestFullscreen())
  await sleep(2500)
  await snap('m16-whole')
  check(await ask(() => Boolean(document.fullscreenElement)), 'it stayed as it was')
  back()
  await sleep(2000)
  await snap('m16-small')
  check(await ask(() => !document.fullscreenElement), 'it stayed large')
  check((await ask(() => location.hash)) === place, 'it left the article as well')
})
const shownNotes = () =>
  shell('dumpsys notification --noredact')
    .split('NotificationRecord(')
    .filter((part) => part.includes(`pkg=${app}`))
    .map((part) => part.match(/android\.title=\S+ \(([^)]*)\)/)?.[1])
/** Lets Android do now what it does about every half hour, and waits until that is done. */
const refresh = async () => {
  const start = Date.now()
  log(shell(`cmd jobscheduler run -f ${app} 1`))
  let state = 'active'
  while (state.includes('active') && Date.now() - start < 60_000) {
    await sleep(700)
    state = shell(`cmd jobscheduler get-job-state ${app} 1`)
  }
  const seconds = (Date.now() - start) / 1000
  log('the work took', seconds, state)
  check(!state.includes('active'), 'the work did not end')
  return seconds
}
/** Gives the app a feed that needs 14 seconds and then brings an alert. */
const slow = seed.replace('.db', '-slow.db')
const forget = () => shell(`rm -rf "/data/data/${app}/app_webview/Default/Local Storage"`)
const isTold = () => shownNotes().some((title) => title?.includes('CVE-2026-7777'))
await step('looks for news while Android keeps the app', async () => {
  fill('force-stop', slow)
  forget()
  shell(`am start -W -n ${main}`)
  // Long enough for the page to be there, and too short for the feed.
  await sleep(3500)
  shell('input keyevent 3')
  // Android freezes it after ten seconds.
  await sleep(18_000)
  const kept = shell(`pidof ${app}`)
  const seconds = await refresh()
  log('notifications', shownNotes())
  check(kept && kept === shell(`pidof ${app}`), 'Android did not keep the app')
  check(isTold(), `nothing was told after ${seconds} seconds`)
})
/** Android 17 does not always show its test tools what lies there. */
const pressNote = async (title) => {
  for (let attempt = 1; ; attempt++) {
    shell('cmd statusbar collapse')
    await sleep(1000)
    shell('cmd statusbar expand-notifications')
    await sleep(2500)
    const words = new RegExp(title.replace(/[^\p{L}\d ]/gu, '.').slice(0, 25), 'u')
    const isPressed = await press(words, 3).then(
      () => true,
      () => false,
    )
    if (isPressed) break
    check(attempt < 5, `Android does not show "${title}"`)
  }
  await sleep(4000)
}
await step('a tap on several alerts opens all of them', async () => {
  // For a moment, each one is also in the list of those that are on their way.
  for (let time = 0; shownNotes().length !== 3 && time < 20; time++) await sleep(500)
  check(shownNotes().length === 3, 'two alerts and their bundle')
  shell('cmd statusbar expand-notifications')
  await snap('b0-bundle', 2500)
  await pressNote('CVE-2026-7777 stops')
  await connect()
  const place = await until(() => location.hash.startsWith('#/alerts') && location.hash)
  await snap('b0-alerts', 2500)
  check(place === '#/alerts', place)
  await until(() =>
    ['CVE-2026-7777', 'CVE-2026-8888'].every((name) => document.body.textContent.includes(name)),
  )
  log('left', shownNotes())
})
await step('looks for news while the app is closed', async () => {
  shell(`am force-stop ${app}`)
  shell(`am start -W -n ${main}`)
  await sleep(2500)
  shell('input keyevent 3')
  await sleep(4000)
  // A new database, so that there is something to tell about.
  fill('kill', slow)
  log('fewer', await (await fetch('http://localhost:8083/one')).text())
  forget()
  log('closed', shell(`pidof ${app}`) || 'yes', shownNotes())
  adb(['logcat', '-c'])
  const seconds = await refresh()
  log(
    adb(['logcat', '-d'])
      .split('\n')
      .filter((line) => /freezing.*flugpost|Flugpost|CONSOLE|AndroidRuntime/.test(line))
      .slice(-12),
  )
  log('notifications', shownNotes())
  shell('cmd statusbar expand-notifications')
  await snap('b1-background', 1500)
  shell('cmd statusbar collapse')
  check(isTold(), `nothing was told after ${seconds} seconds`)
})
await step('that notification opens its article', async () => {
  await pressNote(shownNotes().find((title) => title && title !== 'Flugpost') ?? 'nothing')
  await connect()
  await until(() => Boolean(document.querySelector('.reader-text')))
  log(await ask(() => location.hash))
  await snap('b2-article', 2500)
  back()
  await sleep(1500)
  log('after going back', await ask(() => location.hash))
  const others = shownNotes()
  shell('input keyevent 3')
  await sleep(1500)
  shell(`am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${main}`)
  await sleep(2500)
  log('notifications', others, 'after opening the app', shownNotes())
  check(!shownNotes().some((title) => title && title !== 'Flugpost'), 'old notifications stayed')
})
await step('says whether the phone has an AI', async () => {
  await open()
  await go('#/settings/ai')
  const section = () =>
    [...document.querySelectorAll('.settings-section')]
      .find((section) => section.querySelector('h2, h3')?.textContent.includes('On this phone'))
      ?.textContent.trim()
  const words = await until(section)
  await sleep(2500)
  log(words, '/', await ask(section))
  await snap('w0-ai')
  check(/not|no /i.test(await ask(section)), 'an emulator has no AI')
})
await step('larger text of Android', async () => {
  await go('#/')
  await until(() => Boolean(document.querySelector('.home a')))
  const size = () => ask(() => Number.parseFloat(getComputedStyle(document.body).fontSize))
  const before = await size()
  shell('settings put system font_scale 1.3')
  await sleep(2500)
  await connect()
  const larger = await size()
  log('letters', before, larger)
  await snap('m17-large')
  check(larger > before * 1.2, 'the letters stayed as they were')
  await open()
  await until(() => Boolean(document.querySelector('.home a')))
  check((await size()) === larger, 'another size after the next start')
  shell('settings put system font_scale 1.0')
  await sleep(1500)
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
  await sleep(2500)
  back()
  // The new window began with this page, and only Home lies below it.
  await until(() => location.hash === '#/bookmarks')
  back()
  await until(() => location.hash.length < 3)
  back()
  await sleep(2500)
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
const says = (words) =>
  until((words) => document.querySelector('main')?.textContent.includes(words), words)
await step('saves what can be read of a damaged database', async () => {
  const bytes = readFileSync(seed)
  const size = bytes.readUInt16BE(16)
  const page = (part) => Math.floor((bytes.length / size) * part) * size
  bytes.fill(0xaa, page(0.4), page(0.5))
  writeFileSync('/tmp/damaged.db', bytes)
  fill('force-stop', '/tmp/damaged.db')
  shell(`am start -W -n ${main}`, 60_000)
  await connect()
  await says('Your data is damaged')
  await snap('r1-damaged', 1500)
  const free = () => Number(shell('df -k /data | tail -1').trim().split(/\s+/)[3])
  try {
    log('free before', free())
    shell(`fallocate -l ${(free() - 1024) * 1024} /data/full`, 60_000)
    log('free now', free())
    await tap('main button', 'Save what can be read')
    setPatience(300)
    await until(() => /Nothing is lost|Saved:/.test(document.querySelector('main')?.textContent))
    await snap('r1-full', 1000)
    log('on a full disk', await ask(() => document.querySelector('main').textContent))
    log(shell(`ls -la /data/data/${app}/databases`))
  } finally {
    shell('rm -f /data/full')
  }
  log('free after', free())
  if (await ask(() => /Nothing is lost/.test(document.querySelector('main').textContent))) {
    await tap('main button', 'Go on')
    // The app ends in the middle of it, and nothing of the page is written down yet.
    await sleep(1500)
    shell(`am force-stop ${app}`)
    log(shell(`ls -la /data/data/${app}/databases`))
    shell(`rm -rf "/data/data/${app}/app_webview/Default/Local Storage"`)
    shell(`am start -W -n ${main}`, 60_000)
    await connect()
    await until(() => /damaged/.test(document.body.textContent))
    await sleep(1500)
    await snap('r1-again')
    log('after the end', await ask(() => document.body.innerText.slice(0, 400)))
    if (await ask(() => !document.querySelector('main')?.textContent.includes('Save what'))) {
      await tap('button', 'Save')
      await sleep(3000)
      await connect()
    }
    await until(() => document.querySelector('main')?.textContent.includes('Save what'))
    await tap('main button', 'Save what can be read')
  } else log('NOTE: the disk had room enough')
  await says('Flugpost works again')
  setPatience(40)
  await snap('r2-saved', 1000)
  log(await ask(() => document.querySelector('main').textContent))
  log(shell(`ls -la /data/data/${app}/databases`))
  await tap('main button', 'Open Flugpost')
  await sleep(4000)
  await connect()
  await until(() => Boolean(document.querySelector('.home a, .list a[href]')))
  await snap('r3-home', 2500)
  await go('#/bookmarks')
  await until(() => Boolean(document.querySelector('.list a[href]')))
  log('bookmarks', await ask(() => document.querySelectorAll('.list a[href]').length))
  // The next start is one like any other.
  await sleep(5000)
  await open()
  await until(() => Boolean(document.querySelector('.home a, .list a[href]')))
})
await step('says when the database is gone', async () => {
  await sleep(5000)
  shell(`am force-stop ${app}; rm -f /data/data/${app}/databases/flugpost.db*`)
  shell(`am start -W -n ${main}`, 60_000)
  await connect()
  await says('Your feeds are gone')
  await snap('r4-gone', 1500)
  await tap('main button', 'Begin anew')
  await sleep(4000)
  await connect()
  await until(() => document.querySelector('.page-inner')?.textContent.includes('What do you want'))
  await snap('r5-anew', 1500)
})
await step('lives beside another app that has its name', async () => {
  use('io.github.pyrax.flugpost.tauri')
  log('beside', adb(['install', '-r', process.env.BESIDE], 180_000).trim())
  await open()
  await until(() => Boolean(document.querySelector('.page-inner button')))
  await snap('n1-beside', 1500)
  log(shell('pm list packages flugpost'))
})
writeFileSync(`${out}/packages.txt`, shell('pm list packages flugpost'))
finish()
