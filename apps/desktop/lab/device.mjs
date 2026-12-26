// Hands and eyes for the Android app in an emulator, for the scripts beside this one.
// The page is only asked where things are and what it shows. Everything that happens comes from adb.
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'

export const [apk, seed, out] = process.argv.slice(2)
export let app = 'io.github.pyrax.flugpost'
/** The build for Björn has another id, so that it can stay beside the old app. */
export const use = (id) => {
  app = id
}
mkdirSync(out, { recursive: true })
const start = Date.now()
export const log = (...parts) => {
  const line = `${((Date.now() - start) / 1000).toFixed(1).padStart(6)} ${parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')}`
  console.log(line)
  appendFileSync(`${out}/log.txt`, `${line}\n`)
}
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
export const adb = (args, timeout = 30_000, encoding = 'utf8') => {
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
export const shell = (command, timeout) => adb(['shell', command], timeout).trim()
export const snap = async (name, wait = 0) => {
  await sleep(wait)
  const picture = adb(['exec-out', 'screencap', '-p'], 25_000, 'buffer')
  if (picture) writeFileSync(`${out}/${name}.png`, picture)
}

let socket
let waiting = new Map()
let count = 0
/** A page that somebody looks into may not fall asleep like any other. */
export const leave = () => socket?.close()
/** Connects to the page inside the app. */
export async function connect() {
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
    const isOpen = await new Promise((done) => {
      socket.onopen = () => done(true)
      socket.onerror = () => done(false)
    })
    if (!isOpen) continue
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
export const ask = async (run, ...args) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression: `(${run})(...${JSON.stringify(args)})`,
    awaitPromise: true,
    returnByValue: true,
    // Some things, such as the whole screen, are only for pages that someone touches.
    userGesture: true,
  })
  if (exceptionDetails === 'no answer')
    log('NO ANSWER from', shell(`pidof ${app}`), 'over a connection that is', socket.readyState)
  if (exceptionDetails)
    throw new Error(`in the page: ${JSON.stringify(exceptionDetails).slice(0, 400)}`)
  return result.value
}
/** How often it looks again, 0.4 seconds apart. Slow emulators need more than 16 seconds to add a feed. */
let patience = 40
export const setPatience = (times) => {
  patience = times
}
export const until = async (run, ...args) => {
  // A page that sleeps does not answer at all.
  const end = Date.now() + patience * 1000
  for (let attempt = 0; attempt < patience && Date.now() < end; attempt++) {
    const found = await ask(run, ...args).catch(() => undefined)
    if (found) return found
    await sleep(400)
  }
  throw new Error(`waited in vain for ${run} ${JSON.stringify(args)}`)
}
/** Where something is, by selector and by its text. */
export const placeOf = (selector, text) =>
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
/** On a slow emulator "input tap" can take so long that it holds instead. Only for fields, where Android shows its keyboard. */
export const tap = async (selector, text) => {
  const { x, y } = await placeOf(selector, text)
  if (/input|textarea/.test(selector)) shell(`input tap ${x} ${y}`)
  else await swipe(x, y, x, y, 0)
}
/**
 * Moves a finger over the page. Commands like "input swipe" cannot do this on a slow emulator: they wait after each event,
 * so it becomes a tap or a long press.
 */
export const swipe = async (fromX, fromY, toX, toY, steps = 8) => {
  const ratio = await ask(() => devicePixelRatio)
  const touch = (type, step) =>
    send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        step === undefined
          ? []
          : [
              {
                x: (fromX + ((toX - fromX) * step) / (steps || 1)) / ratio,
                y: (fromY + ((toY - fromY) * step) / (steps || 1)) / ratio,
              },
            ],
    })
  const all = [touch('touchStart', 0)]
  for (let step = 1; step <= steps; step++) {
    await sleep(16)
    all.push(touch('touchMove', step))
  }
  await sleep(16)
  all.push(touch('touchEnd'))
  await Promise.all(all)
}
export const back = () => shell('input keyevent 4')
export const go = async (hash) => {
  await ask((hash) => location.assign(hash), hash)
  await sleep(1200)
}
export const open = async () => {
  shell(`am force-stop ${app}`)
  const answer = shell(
    `am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${app}/io.github.pyrax.flugpost.MainActivity`,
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
export const film = async (name, seconds, run) => {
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
export const problems = []
/** Another app of a slow emulator may say that it does not respond. That covers everything until someone answers. */
const isCovered = () => {
  shell('uiautomator dump /sdcard/cover.xml', 40_000)
  const spot = shell('cat /sdcard/cover.xml').match(
    /text="Wait"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/,
  )
  if (!spot) return false
  const [left, top, right, bottom] = spot.slice(1).map(Number)
  shell(`input tap ${(left + right) / 2} ${(top + bottom) / 2}`)
  return true
}
export const step = async (name, run) => {
  try {
    try {
      await run()
    } catch (error) {
      if (!isCovered()) throw error
      log('AGAIN, something of Android covered the app:', name, error.message.slice(0, 80))
      shell('cmd statusbar collapse')
      await open()
      await run()
    }
    log('ok  ', name)
  } catch (error) {
    problems.push(name)
    log('FAIL', name, error.message)
    await snap(`fail-${problems.length}`).catch(() => {})
    // What is still open would make the next steps fail as well.
    shell('cmd statusbar collapse')
    await open().catch(() => {})
  }
}
export const check = (is, what) => {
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

export function finish() {
  log(problems.length ? `PROBLEMS: ${problems.join('; ')}` : 'Everything worked.')
  notes.kill()
  socket?.close()
  process.exit(problems.length ? 1 : 0)
}

/** Puts the invented news into the database of the app. */
export function fill(end = 'force-stop', news = seed) {
  // Android only closes an app that it no longer counts as the one in front, which can take a while.
  shell(`for i in $(seq 15); do am ${end} ${app}; sleep 1; pidof ${app} || break; done`, 60_000)
  const folder = `/data/data/${app}`
  const owner = shell(`stat -c %u ${folder}`)
  shell(`mkdir -p ${folder}/databases && rm -f ${folder}/databases/flugpost.db*`)
  adb(['push', news, `${folder}/databases/flugpost.db`], 60_000)
  // Android's own label carries the number of the app, which is a new one after every installation.
  shell(
    `chown -R ${owner}:${owner} ${folder}/databases; chcon -R "$(stat -c %C ${folder})" ${folder}/databases`,
  )
}
