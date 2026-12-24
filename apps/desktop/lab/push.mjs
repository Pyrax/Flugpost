// A real Flugpost server, Google's push service and the app in an emulator.
import { createServer } from 'node:http'
import {
  adb,
  app,
  ask,
  back,
  check,
  connect,
  finish,
  go,
  log,
  open,
  shell,
  sleep,
  snap,
  step,
  tap,
  until,
} from './device.mjs'

const main = `${app}/.MainActivity`
const base = 'http://127.0.0.1:4400'
const items = [['The first article', 'It was there before.', 3 * 3600e3]]
let asked = 0
createServer((request, answer) => {
  asked++
  log('the feed was asked by', request.headers['user-agent']?.slice(0, 60) ?? '')
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Orbit Report</title><link>http://10.0.2.2:8090/</link>
${items
  .map(
    ([title, text, age], i) =>
      `<item><title>${title}</title><guid isPermaLink="false">item-${i}</guid><link>http://10.0.2.2:8090/${i}</link><pubDate>${new Date(start - age).toUTCString()}</pubDate><description>${text}</description></item>`,
  )
  .reverse()
  .join('')}</channel></rss>`
  answer.writeHead(request.url === '/feed.xml' ? 200 : 404, {
    'Content-Type': 'application/rss+xml',
  })
  answer.end(request.url === '/feed.xml' ? xml : '')
}).listen(8090, '0.0.0.0')
const start = Date.now()

let cookie = ''
const post = async (path, body) => {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`)
  cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
  return text ? JSON.parse(text) : undefined
}
const call = (name, input = {}) => post(`/api/call/${name}`, input)
const publish = async (title, text) => {
  items.push([title, text, 0])
  const time = Date.now()
  await call('feeds.refresh')
  return time
}

const press = async (pattern, times = 12) => {
  for (let attempt = 0; attempt < times; attempt++) {
    shell('uiautomator dump /sdcard/screen.xml 2>&1', 40_000)
    const xml = adb(['exec-out', 'cat', '/sdcard/screen.xml'])
    const node = [...xml.matchAll(/<node [^>]*>/g)]
      .map(([node]) => node)
      .find((node) => pattern.test(`${node.match(/ text="([^"]*)"/)?.[1]}`))
    const box = node
      ?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
      ?.slice(1)
      .map(Number)
    if (box) {
      shell(`input tap ${(box[0] + box[2]) / 2} ${(box[1] + box[3]) / 2}`)
      return sleep(1200)
    }
    await sleep(700)
  }
  throw new Error(`Android shows nothing like ${pattern}`)
}
const shown = () =>
  shell('dumpsys notification --noredact')
    .split('NotificationRecord(')
    .filter((part) => part.includes(`pkg=${app}`))
    .map((part) =>
      [
        part.match(/android\.title=\S+ \(([^)]*)\)/)?.[1],
        part.match(/android\.(?:bigT|t)ext=\S+ \(([^)]*)\)/)?.[1]?.slice(0, 80),
      ].join(' / '),
    )
const arrives = async (title, since, seconds = 60) => {
  while (Date.now() - since < seconds * 1000) {
    if (shown().some((line) => line.includes(title))) return (Date.now() - since) / 1000
    await sleep(400)
  }
  throw new Error(`"${title}" did not arrive: ${JSON.stringify(shown())}`)
}
const refresh = async () => {
  log(shell(`cmd jobscheduler run -f ${app} 1`))
  for (let i = 0; i < 80; i++) {
    await sleep(700)
    if (!shell(`cmd jobscheduler get-job-state ${app} 1`).includes('active')) break
  }
}
const isOn = () =>
  document.querySelector('[role="switch"][aria-label^="At once"], label')?.textContent
const theSwitch = () => {
  const found = [...document.querySelectorAll('label, .setting')].find(({ textContent }) =>
    textContent.startsWith('At once from'),
  )
  if (!found) return
  const input = found.querySelector('input, [role="switch"]')
  return {
    text: found.textContent,
    isOn: input?.checked ?? input?.getAttribute('aria-checked') === 'true',
    isBusy: input?.disabled ?? false,
  }
}
void isOn

for (let i = 0; i < 30 && !shell('ping -c 1 -W 1 10.0.2.2 2>&1').includes('1 received'); i++)
  await sleep(1000)
log('Play services', shell('dumpsys package com.google.android.gms | grep versionName | head -1'))
await step('the server is ready', async () => {
  await post('/api/setup', { name: 'Ada', password: 'correct horse battery', code: 'ABCD1234' })
  await call('settings.update', { notifications: { quiet: false, enabled: false } })
  await call('feeds.add', { url: 'http://10.0.2.2:8090/feed.xml' })
  await call('rules.save', { kind: 'alert', name: 'Rockets', spec: { terms: ['rocket'] } })
  log(await call('feeds.list'))
})
await step('without a server, nothing about it is there', async () => {
  await open()
  await until(() => Boolean(document.querySelector('.page-inner')))
  await go('#/settings/notifications')
  await sleep(2500)
  log(await ask(() => document.querySelector('main, #main, .app')?.textContent.slice(0, 700)))
  check(!(await ask(theSwitch)), 'the switch is there without a server')
  check(
    !shell(`run-as ${app} ls shared_prefs 2>&1; ls /data/data/${app}/shared_prefs 2>&1`).includes(
      'unifiedpush',
    ),
    'UnifiedPush did something already',
  )
  log(shell(`ls /data/data/${app}/shared_prefs /data/data/${app}/files 2>&1`))
  await snap('p0-without')
})
await step('connects with the server', async () => {
  const { code, ...rest } = await call('accounts.pairPhone', {})
  log('code', Boolean(code), rest)
  shell(
    `am start -a android.intent.action.VIEW -d "flugpost://connect?url=http%3A%2F%2F10.0.2.2%3A4400&key=${encodeURIComponent(code)}" -n ${main}`,
  )
  await until(() => Boolean(document.querySelector('dialog[open] input')))
  await sleep(1000)
  await tap('dialog[open] button', 'Connect')
  await until(() => !document.querySelector('dialog[open]'))
  await go('#/settings/notifications')
  const state = await until(theSwitch)
  log(state)
  check(!state.isOn, 'it is on already')
  await snap('p1-off', 1500)
})
await step('an alert without push does not come at once', async () => {
  shell('input keyevent 3')
  await sleep(1500)
  await publish('A rocket for nobody', 'Nobody asked for this at once.')
  await sleep(12_000)
  log(shown())
  check(!shown().some((line) => line.includes('for nobody')), 'it came')
  shell(`am start -W -n ${main}`)
  await connect()
})
await step('turns it on', async () => {
  await go('#/settings/notifications')
  await until(theSwitch)
  await tap('label, .setting', 'At once from')
  await press(/^Allow$/, 6).catch(() => log('Android did not ask'))
  for (let i = 0; i < 60; i++) {
    const state = await ask(theSwitch)
    if (state?.isOn && !state.isBusy) break
    await sleep(1000)
  }
  const state = await ask(theSwitch)
  log(
    state,
    await ask(() =>
      [...document.querySelectorAll('[role="status"], [role="alert"], .toast')].map(
        ({ textContent }) => textContent,
      ),
    ),
  )
  await snap('p2-on', 500)
  check(state.isOn, 'it stayed off')
  check(state.text.includes('Google'), 'the service has no name')
  log(await call('accounts.devices'))
})
await step('an alert arrives while the app is out of sight', async () => {
  shell('input keyevent 3')
  await sleep(2000)
  const since = await publish(
    'A rocket leaves the harbour',
    'It flies to the moon &amp; back. Größe: 12 m, 東京.',
  )
  log('seconds', await arrives('leaves the harbour', since), shown())
  shell('cmd statusbar expand-notifications')
  await snap('p3-alert', 1500)
  shell('cmd statusbar collapse')
})
await step('an alert arrives while the app is closed', async () => {
  for (let i = 0; i < 20 && shell(`pidof ${app}`); i++) {
    shell(`am kill ${app}`)
    await sleep(1000)
  }
  log('closed', shell(`pidof ${app}`) || 'yes')
  check(!shell(`pidof ${app}`), 'Android keeps the app')
  adb(['logcat', '-c'])
  const since = await publish('Another rocket comes home', 'It lands in the sea.')
  log('seconds', await arrives('comes home', since), shown())
  log(
    adb(['logcat', '-d'])
      .split('\n')
      .filter((line) => /AndroidRuntime|FATAL|unifiedpush|UnifiedPush|flugpost/i.test(line))
      .slice(-15),
  )
  shell('cmd statusbar expand-notifications')
  await snap('p4-closed', 1500)
  shell('cmd statusbar collapse')
})
await step('the phone itself does not tell it again', async () => {
  const before = shown().length
  const { length } = shown().filter((line) => line.includes('comes home'))
  await refresh()
  log(before, shown())
  check(
    shown().filter((line) => line.includes('comes home')).length === length,
    'it is there twice',
  )
})
await step('a tap opens an article that the phone does not have yet', async () => {
  for (let i = 0; i < 20 && shell(`pidof ${app}`); i++) {
    shell(`am kill ${app}`)
    await sleep(1000)
  }
  const since = await publish('A rocket of paper', 'Children fold it in the park.')
  await arrives('of paper', since)
  shell('cmd statusbar expand-notifications')
  await sleep(2000)
  await press(/A rocket of paper/)
  await connect()
  for (let i = 0; i < 20; i++) {
    const place = await ask(() => [
      location.hash,
      document.querySelector('.reader, .page-inner')?.textContent.slice(0, 160),
    ]).catch(() => undefined)
    log(place)
    if (place?.[1]?.includes('Children fold')) break
    if (i === 1) await snap('p5-coming')
    await sleep(700)
  }
  await snap('p5-article', 1000)
  check(
    await ask(() => document.body.textContent.includes('Children fold')),
    'the article is not there',
  )
})
await step('new articles: the server tells, and the phone does not', async () => {
  await call('settings.update', { notifications: { enabled: true, everyMinutes: 15 } })
  shell('input keyevent 3')
  const since = await publish('Quiet words about ships', 'No alert for these.')
  log('seconds', await arrives('new article', since, 90), shown())
  await refresh()
  log(shown())
  check(shown().filter((line) => /new article/.test(line)).length === 1, 'the phone told the same')
  shell('cmd statusbar expand-notifications')
  await snap('p6-news', 1500)
  shell('cmd statusbar collapse')
})
await step('turning it off stops everything', async () => {
  shell(`am start -W -n ${main}`)
  await connect()
  await go('#/settings/notifications')
  await until(theSwitch)
  await tap('label, .setting', 'At once from')
  for (let i = 0; i < 20 && (await ask(theSwitch))?.isOn; i++) await sleep(700)
  log(await ask(theSwitch))
  check(!(await ask(theSwitch)).isOn, 'it is still on')
  shell('input keyevent 3')
  await sleep(1000)
  await publish('A rocket that nobody hears', 'Silence.')
  await sleep(15_000)
  log(shown())
  check(!shown().some((line) => line.includes('nobody hears')), 'it came')
})
await step('a phone that is signed out hears nothing more', async () => {
  shell(`am start -W -n ${main}`)
  await connect()
  await go('#/settings/notifications')
  await until(theSwitch)
  await tap('label, .setting', 'At once from')
  for (let i = 0; i < 40 && !(await ask(theSwitch))?.isOn; i++) await sleep(1000)
  check((await ask(theSwitch)).isOn, 'it did not turn on again')
  const devices = await call('accounts.devices')
  log(devices)
  for (const { id, kind } of devices)
    if (kind === 'device') await call('accounts.removeDevice', { id })
  shell('input keyevent 3')
  await publish('A rocket for a lost phone', 'Silence again.')
  await sleep(15_000)
  log(shown())
  check(!shown().some((line) => line.includes('lost phone')), 'it came')
})
log('the feed was asked', asked, 'times')
void back
finish()
