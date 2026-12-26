import { execFileSync } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
export const out = process.env.OUT ?? '/tmp/out'
const begin = Date.now()
export const log = (...parts) => {
  const line = `${((Date.now() - begin) / 1000).toFixed(1).padStart(6)} ${parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')}`
  console.log(line)
  appendFileSync(`${out}/log.txt`, `${line}\n`)
}
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
export const adb = (args, timeout = 30_000, encoding = 'utf8') => {
  try {
    return execFileSync('adb', args, { timeout, encoding, maxBuffer: 64e6, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    log('adb', args.join(' ').slice(0, 120), 'failed:', String(error.stderr || error.message).trim().slice(0, 300))
    return encoding === 'utf8' ? '' : undefined
  }
}
export const shell = (command, timeout) => adb(['shell', command], timeout).trim()
export const snap = async (name, wait = 0) => {
  await sleep(wait)
  const picture = adb(['exec-out', 'screencap', '-p'], 25_000, 'buffer')
  if (picture) writeFileSync(`${out}/${name}.png`, picture)
}
const web = 'io.github.pyrax.flugpost.MainActivity'
export const apps = { app: { id: 'io.github.pyrax.flugpost', main: web } }
export const stop = (app) => shell(`am force-stop ${apps[app].id}`)
export const open = (app, more = '-a android.intent.action.MAIN -c android.intent.category.LAUNCHER') =>
  shell(`am start -W ${more} -n ${apps[app].id}/${apps[app].main}`, 60_000)
export const home = () => shell('input keyevent 3')
export function prepare() {
  adb(['root'])
  adb(['wait-for-device'])
  log(shell('getprop ro.product.cpu.abilist'), shell('getprop ro.build.version.sdk'))
  shell('settings put global hide_error_dialogs 1; settings put system screen_off_timeout 1800000')
  for (const name of ['com.google.android.googlequicksearchbox', 'com.android.chrome', 'com.google.android.apps.photos', 'com.google.android.youtube', 'com.google.android.gm', 'com.google.android.apps.messaging', 'com.google.android.apps.maps'])
    shell(`pm disable-user --user 0 ${name}`, 10_000)
  adb(['logcat', '-G', '16M'])
  adb(['logcat', '-c'])
}

/** Asks the page of a Tauri app. */
export async function ask(app, expression) {
  const pid = shell(`pidof ${apps[app].id}`)
  adb(['forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`])
  const [page] = await (await fetch('http://127.0.0.1:9333/json')).json()
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error('no page')) })
  const answer = new Promise((done) => { socket.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id === 1) done(m.result?.result?.value ?? JSON.stringify(m)) } })
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
  const value = await Promise.race([answer, sleep(10_000)])
  socket.close()
  return value
}
