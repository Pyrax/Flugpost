// Goes through the Android app in an emulator, as a person does it, and takes pictures.
// The page is only asked where things are and what it shows. Everything that happens comes from adb.
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'

const [apk, seed, out] = process.argv.slice(2)
const app = 'io.github.pyrax.flugpost.tauri'
mkdirSync(out, { recursive: true })
const start = Date.now()
const log = (...parts) => {
  const line = `${((Date.now() - start) / 1000).toFixed(1).padStart(6)} ${parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')}`
  console.log(line)
  appendFileSync(`${out}/log.txt`, `${line}\n`)
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const adb = (args, timeout = 30_000, encoding = 'utf8') => {
  try {
    return execFileSync('adb', args, {
      timeout,
      encoding,
      maxBuffer: 64e6,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    log(
      'adb',
      args.join(' ').slice(0, 90),
      'failed:',
      String(error.stderr || error.message)
        .trim()
        .slice(0, 200),
    )
    return encoding === 'utf8' ? '' : undefined
  }
}
const shell = (command, timeout) => adb(['shell', command], timeout).trim()
const snap = async (name, wait = 0) => {
  await sleep(wait)
  const picture = adb(['exec-out', 'screencap', '-p'], 25_000, 'buffer')
  if (picture) writeFileSync(`${out}/${name}.png`, picture)
}

let socket
let waiting = new Map()
let count = 0
/** Connects to the page inside the app. */
async function connect() {
  socket?.close()
  for (let attempt = 0; attempt < 40; attempt++) {
    await sleep(500)
    const pid = shell(`pidof ${app}`)
    if (!pid) continue
    adb(['forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`])
    const pages = await fetch('http://127.0.0.1:9333/json', { signal: AbortSignal.timeout(4000) })
      .then((answer) => answer.json())
      .catch(() => [])
    const page = pages.find(({ url }) => url.includes('tauri.localhost'))
    if (!page) continue
    waiting = new Map()
    socket = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((done, fail) => {
      socket.onopen = done
      socket.onerror = () => fail(new Error('no connection to the page'))
    })
    socket.onmessage = ({ data }) => {
      const { id, result, method, params } = JSON.parse(data)
      if (method === 'Runtime.exceptionThrown')
        log('PAGE ERROR', params.exceptionDetails.exception?.description ?? params)
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error')
        log(
          'PAGE CONSOLE',
          params.args
            .map(({ value, description }) => value ?? description)
            .join(' ')
            .slice(0, 400),
        )
      if (method === 'Log.entryAdded' && params.entry.level === 'error')
        log('PAGE LOG', params.entry.text, params.entry.url ?? '')
      waiting.get(id)?.(result)
      waiting.delete(id)
    }
    send('Runtime.enable')
    send('Log.enable')
    return
  }
  throw new Error('the page never came')
}
const send = (method, params = {}) => {
  const id = ++count
  socket.send(JSON.stringify({ id, method, params }))
  return Promise.race([
    new Promise((done) => waiting.set(id, done)),
    sleep(20_000).then(() => ({ exceptionDetails: 'no answer' })),
  ])
}
/** Runs a function in the page. */
const ask = async (run, ...args) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression: `(${run})(...${JSON.stringify(args)})`,
    awaitPromise: true,
    returnByValue: true,
  })
  if (exceptionDetails)
    throw new Error(`in the page: ${JSON.stringify(exceptionDetails).slice(0, 400)}`)
  return result.value
}
/** How often it looks again, 0.4 seconds apart. Slow emulators need more than 16 seconds to add a feed. */
let patience = 40
const until = async (run, ...args) => {
  for (let attempt = 0; attempt < patience; attempt++) {
    const found = await ask(run, ...args).catch(() => undefined)
    if (found) return found
    await sleep(400)
  }
  throw new Error(`waited in vain for ${run} ${JSON.stringify(args)}`)
}
/** Where something is, by selector and by its text. */
const placeOf = (selector, text) =>
  until(
    (selector, text) => {
      const all = [...document.querySelectorAll(selector)]
      const found = all.find((element) => {
        const { width, height } = element.getBoundingClientRect()
        return width > 0 && height > 0 && (!text || element.textContent.includes(text))
      })
      if (!found) return
      const { top, bottom } = found.getBoundingClientRect()
      if (top < 60 || bottom > innerHeight - 90) found.scrollIntoView({ block: 'center' })
      const box = found.getBoundingClientRect()
      return {
        x: Math.round((box.left + box.width / 2) * devicePixelRatio),
        y: Math.round((Math.max(box.top, 0) + Math.min(box.height, 160) / 2) * devicePixelRatio),
      }
    },
    selector,
    text,
  )
const tap = async (selector, text) => {
  const { x, y } = await placeOf(selector, text)
  shell(`input tap ${x} ${y}`)
}
const back = () => shell('input keyevent 4')
const go = async (hash) => {
  await ask((hash) => location.assign(hash), hash)
  await sleep(1200)
}
const open = async () => {
  shell(`am force-stop ${app}`)
  const answer = shell(
    `am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${app}/.MainActivity`,
    60_000,
  )
  log('started', answer.match(/TotalTime: \d+/)?.[0] ?? answer.slice(0, 200))
  await connect()
  // An emulator can be busy with itself for a while after an installation.
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await ask(() => Boolean(document.querySelector('.app'))).catch(() => false)) return
    await sleep(500)
  }
  throw new Error('the first screen never came')
}
const film = async (name, seconds, run) => {
  const camera = spawn(
    'adb',
    [
      'shell',
      'screenrecord',
      '--bit-rate',
      '8000000',
      '--size',
      '540x1200',
      '--time-limit',
      String(seconds),
      `/sdcard/${name}.mp4`,
    ],
    { stdio: 'ignore' },
  )
  const end = new Promise((done) => camera.on('exit', done))
  await sleep(1500)
  await run()
  await Promise.race([end, sleep(seconds * 1000 + 8000)])
  await sleep(700)
  adb(['pull', `/sdcard/${name}.mp4`, `${out}/${name}.mp4`], 40_000)
}
const problems = []
const step = async (name, run) => {
  try {
    await run()
    log('ok  ', name)
  } catch (error) {
    problems.push(name)
    log('FAIL', name, error.message)
    await snap(`fail-${problems.length}`).catch(() => {})
  }
}
const check = (is, what) => {
  if (!is) throw new Error(what)
}

adb(['root'])
await sleep(3000)
adb(['wait-for-device'])
shell('settings put global hide_error_dialogs 1')
shell('settings put system screen_off_timeout 1800000')
for (const name of [
  'window_animation_scale',
  'transition_animation_scale',
  'animator_duration_scale',
])
  shell(`settings put global ${name} 1`)
for (const name of [
  'googlequicksearchbox',
  'apps.photos',
  'youtube',
  'gm',
  'apps.messaging',
  'apps.maps',
])
  shell(`pm disable-user --user 0 com.google.android.${name}`, 10_000)
shell('pm disable-user --user 0 com.android.chrome', 10_000)
log('Android', shell('getprop ro.build.version.release'), shell('getprop ro.product.cpu.abilist'))
log('WebView', shell('dumpsys webviewupdate | grep -i "current webview package"'))
log('install', adb(['install', '-r', apk], 180_000).trim())
adb(['logcat', '-c'])
const notes = spawn(
  'sh',
  [
    '-c',
    `adb logcat | grep --line-buffered -iE 'flugpost|AndroidRuntime|FATAL|RustStdoutStderr|Tauri|chromium|lowmemory| ANR ' > ${out}/logcat.txt`,
  ],
  { stdio: 'ignore' },
)

/** Android has a thin bar for gestures or three buttons, which are twice as high. */
const setBar = (name) => {
  for (const other of ['threebutton', 'gestural'])
    shell(
      `cmd overlay ${other === name ? 'enable-exclusive --category' : 'disable'} com.android.internal.systemui.navbar.${other}`,
    )
}
/** What can be tapped at the end of the first screen lies above that bar. */
const aboveBar = () =>
  ask(() => {
    const bar = Number.parseFloat(document.documentElement.style.getPropertyValue('--inset-bottom'))
    const last = [...document.querySelectorAll('.page-inner button')].at(-1).getBoundingClientRect()
    return { bar, room: Math.round(innerHeight - bar - last.bottom) }
  })
for (const bar of ['threebutton', 'gestural'])
  await step(`the first screen ends above the bar: ${bar}`, async () => {
    setBar(bar)
    await sleep(3000)
    await open()
    await tap('.page-inner button', 'Design')
    await sleep(1500)
    const { bar: height, room } = await aboveBar()
    log('bar', height, 'room above it', room)
    await snap(`a0-${bar}`)
    check(height > (bar === 'threebutton' ? 40 : 10), 'the bar has the wrong height')
    check(room >= 0, 'the button lies below the bar')
    // The finger of a person hits the button, and not the bar.
    const { x, y } = await placeOf('.page-inner button', 'Design')
    shell(`input tap ${x} ${y}`)
    await sleep(700)
    await tap('.page-inner button', 'Continue')
    await until(() => document.querySelector('.page-inner')?.textContent.includes('Choose a look'))
    await sleep(1000)
    await snap(`a0-${bar}-look`)
    check((await aboveBar()).room >= 0, 'the button on the second page lies below the bar')
  })
// Android 17 goes through everything else with the three buttons, the others with gestures.
if (Number(shell('getprop ro.build.version.sdk')) >= 37) setBar('threebutton')
await step('first start', async () => {
  await open()
  log(
    await ask(() => ({
      agent: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0],
      size: [innerWidth, innerHeight, devicePixelRatio],
      shell: document.documentElement.dataset.shell,
      insets: ['top', 'right', 'bottom', 'left'].map((side) =>
        document.documentElement.style.getPropertyValue(`--inset-${side}`),
      ),
      secure: isSecureContext,
      moves: 'startViewTransition' in document,
      still: matchMedia('(prefers-reduced-motion: reduce)').matches,
    })),
  )
  await snap('a1-welcome', 2500)
})
await step('add a website over the network, with the keyboard', async () => {
  await tap('.page-inner form input')
  for (let i = 0; i < 12 && (await ask(() => innerHeight > 700)); i++) await sleep(500)
  await sleep(1500)
  log(
    'before typing',
    await ask(() => {
      const { left, top, bottom } = document.activeElement.getBoundingClientRect()
      const seen = document.elementFromPoint(left + 20, (top + bottom) / 2)
      return { height: innerHeight, bottom, seen: seen === document.activeElement }
    }),
  )
  await snap('a2-field')
  shell('input text http://10.0.2.2:8082/')
  await sleep(1000)
  const { height, field } = await ask(() => ({
    height: innerHeight,
    field: document.activeElement.getBoundingClientRect().bottom,
  }))
  log('with the keyboard', { height, field })
  await snap('a2-keyboard')
  check(field <= height, 'the keyboard lies on the field')
  shell('input keyevent 66')
  patience = 150
  await until(() => document.querySelector('.page-inner')?.textContent.includes('Harbour Times'))
  patience = 40
  if (shell('dumpsys input_method | grep -c mInputShown=true') !== '0') back()
  await sleep(1500)
  await tap('.page-inner button', 'Continue')
  await sleep(1500)
  await snap('a3-look')
  await tap('.page-inner button', 'Start reading')
  await until(() => document.querySelector('#main')?.textContent.includes('Paulo'))
  await snap('a4-home', 3000)
})
await step('the whole article comes from its website', async () => {
  await tap('#main a[href*="home/"]', 'Paulo')
  await until(() => Boolean(document.querySelector('.reader-text')))
  await snap('a5-article', 2500)
  // It comes by itself, or on demand when a setting says so.
  if (await ask(() => Boolean(document.querySelector('[data-whole]')))) await tap('[data-whole]')
  await until(() => document.querySelector('.reader-text').textContent.includes('Absatz 9'))
  await snap('a6-whole', 1500)
  back()
  await until(() => !document.querySelector('.reader'))
})

patience = 40
shell(`am force-stop ${app}`)
const folder = `/data/data/${app}`
const owner = shell(`stat -c %u ${folder}`)
shell(`rm -f ${folder}/flugpost.db*`)
adb(['push', seed, `${folder}/flugpost.db`], 60_000)
shell(`chown ${owner}:${owner} ${folder}/flugpost.db; restorecon -R ${folder}`)

await step('opens with news', async () => {
  await open()
  await until(() => Boolean(document.querySelector('.home a')))
  await ask(() => {
    window.moves = 0
    const start = document.startViewTransition.bind(document)
    document.startViewTransition = (show) => {
      window.moves++
      return start(show)
    }
  })
})
for (const [theme, mode] of [
  ['Airship', 'Light'],
  ['Airship', 'Dark'],
  ['Altitude', 'Light'],
  ['Night market', 'Dark'],
  ['Station', 'Light'],
  ['Archive', 'Light'],
]) {
  const name = `${theme.split(' ')[0].toLowerCase()}-${mode.toLowerCase()}`
  await step(`${theme}, ${mode}: into an article and back`, async () => {
    await go('#/settings/appearance')
    await ask(
      (theme, mode) => {
        const all = [...document.querySelectorAll('label, button')]
        all.find((element) => element.textContent.trim().startsWith(theme))?.click()
        all.find((element) => element.textContent.trim() === mode)?.click()
      },
      theme,
      mode,
    )
    await until(
      (id) => document.documentElement.dataset.theme === id,
      theme.toLowerCase().replace(' ', '-'),
    )
    await go('#/home')
    await snap(`b-${name}-home`, 2500)
    const before = await ask(() => window.moves)
    // One of the smaller stories below as well for the airship, which then changes its billboard.
    const stories =
      theme === 'Airship' && mode === 'Light'
        ? ['.deck-lead a[href*="home/"], .deck-board', '.deck-cards a[href*="home/"]']
        : ['#main a[href*="home/"]']
    await film(`c-${name}`, stories.length * 7 + 2, async () => {
      for (const story of stories) {
        await tap(story)
        await until(() => Boolean(document.querySelector('.reader-text')))
        await sleep(2200)
        if (story === stories[0]) await snap(`b-${name}-article`)
        back()
        await until(() => !document.querySelector('.reader'))
        await sleep(1200)
      }
    })
    const moves = (await ask(() => window.moves)) - before
    log(theme, mode, 'transitions', moves, 'of', stories.length * 2)
    check(moves === stories.length * 2, 'a transition is missing')
  })
}
await step('a list scrolls, and keeps its place', async () => {
  await go('#/unread')
  await placeOf('.list a[href]')
  const [x, from, to] = await ask(() =>
    [innerWidth / 2, innerHeight * 0.75, innerHeight * 0.35].map((at) =>
      Math.round(at * devicePixelRatio),
    ),
  )
  await ask(() => {
    window.frames_ = []
    const box = document.querySelector('.list > .pane-scroll')
    const note = (time) => {
      window.frames_.push([Math.round(time), Math.round(box.scrollTop)])
      if (window.frames_.length < 600) requestAnimationFrame(note)
    }
    requestAnimationFrame(note)
  })
  await film('d-list', 6, async () => {
    for (let i = 0; i < 3; i++) {
      shell(`input swipe ${x} ${from} ${x} ${to} 320`)
      await sleep(900)
    }
  })
  const top = await ask(() => document.querySelector('.list > .pane-scroll').scrollTop)
  log('list at', top, 'frames', await ask(() => window.frames_.length))
  check(top > 200, 'the list did not scroll')
  await snap('d1-list')
  const { x: at, y } = await ask(() => {
    const row = [...document.querySelectorAll('.list a[href]')].find(
      (row) => row.getBoundingClientRect().top > innerHeight * 0.3,
    )
    const box = row.getBoundingClientRect()
    return {
      x: Math.round((box.left + 80) * devicePixelRatio),
      y: Math.round((box.top + 24) * devicePixelRatio),
    }
  })
  shell(`input tap ${at} ${y}`)
  await until(() => Boolean(document.querySelector('.reader-text')))
  await sleep(1500)
  shell(`input swipe ${x} ${from} ${x} ${to} 320`)
  await sleep(1200)
  log('article at', await ask(() => document.querySelector('.reader').scrollTop))
  await snap('d2-article')
  back()
  await until(() => !document.querySelector('.reader'))
  await sleep(1500)
  const again = await ask(() => document.querySelector('.list > .pane-scroll').scrollTop)
  log('list again at', again)
  check(Math.abs(again - top) < 60, 'the list jumped')
})
await step('the back button closes what is on top first', async () => {
  await go('#/home')
  await tap('.top button[aria-label="Assistant"], .top button[title^="Assistant"]')
  await until(() => Boolean(document.querySelector('.chat-panel')))
  await snap('e1-chat', 1500)
  await tap('.chat-panel textarea, .chat-panel input')
  await snap('e2-chat-keyboard', 2500)
  log(
    await ask(() => ({
      height: innerHeight,
      field: document.activeElement.getBoundingClientRect().bottom,
    })),
  )
  for (let i = 0; i < 3 && (await ask(() => Boolean(document.querySelector('.chat-panel')))); i++) {
    back()
    await sleep(1200)
  }
  check(
    await ask(() => !document.querySelector('.chat-panel') && location.hash === '#/home'),
    'the panel is still there',
  )
})
await step('follows the system into the night', async () => {
  await go('#/settings/appearance')
  await ask(() =>
    [...document.querySelectorAll('label, button')]
      .findLast((element) => /^(System|Automatic|Like|As )/.test(element.textContent.trim()))
      ?.click(),
  )
  shell('cmd uimode night yes')
  await sleep(2500)
  log(
    'mode',
    await ask(() => [
      document.documentElement.dataset.mode,
      matchMedia('(prefers-color-scheme: dark)').matches,
    ]),
  )
  await go('#/feeds')
  await until(() => document.querySelector('#main').textContent.includes('Hafenpost'))
  await snap('f1-night', 4000)
})
await step('marks the theme that was chosen', async () => {
  await go('#/settings/appearance')
  for (const name of ['Station', 'Night market', 'Archive', 'Airship', 'Altitude']) {
    await placeOf('.theme-card', name)
    await sleep(1200)
    await tap('.theme-card', name)
    await sleep(1800)
    const chosen = await ask(() =>
      [...document.querySelectorAll('.theme-card')]
        .filter((card) => card.matches('.theme-card-chosen') || card.querySelector('svg'))
        .map((card) => card.textContent.trim().slice(0, 14)),
    )
    log('chose', name, 'marked', chosen)
    await snap(`f2-${name.toLowerCase().replace(' ', '-')}`)
    check(chosen.length === 1 && chosen[0].startsWith(name), 'the wrong theme is marked')
  }
})
shell('cmd uimode night no')
// The film shows whether an empty page comes between the start picture and the news.
await step('starts with the news', async () => {
  shell(`am force-stop ${app}`)
  await sleep(1500)
  await film('g0-start', 9, async () => {
    shell(
      `am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${app}/.MainActivity`,
    )
  })
})
await step('leaves with the back button and comes back', async () => {
  await open()
  await until(() => Boolean(document.querySelector('.home a')))
  back()
  await sleep(2000)
  const front = () =>
    shell('dumpsys activity activities | grep -E "topResumedActivity|ResumedActivity" | head -1')
  const away = front()
  shell(
    `am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${app}/.MainActivity`,
  )
  await sleep(4000)
  const here = front()
  await ask(() => document.querySelector('.home a').textContent)
  log('away', away, 'here', here)
  check(!away.includes(app) && here.includes(app), 'did not leave or did not come back')
  await snap('g1-again')
})
if (process.env.LYNX) {
  await step('both apps side by side', async () => {
    log('install', adb(['install', '-r', process.env.LYNX], 180_000).trim())
    const both = shell('pm list packages flugpost')
    log(both)
    check(/flugpost$/m.test(both) && both.includes('flugpost.tauri'), 'one of them is missing')
    for (const name of ['io.github.pyrax.flugpost', app])
      log(
        name,
        shell(`dumpsys package ${name} | grep -E "versionName|primaryCpuAbi" | tr -s ' \n' ' '`),
      )
  })
}
log(problems.length ? `PROBLEMS: ${problems.join('; ')}` : 'Everything worked.')
notes.kill()
socket?.close()
process.exit(0)
