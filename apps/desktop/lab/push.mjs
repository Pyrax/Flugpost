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
  // The server asks a feed only now and then, but this one now.
  await call('feeds.refresh', { id: (await call('feeds.list')).feeds[0].id })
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
/** Which articles were told by whom, as Notes.kt keeps it. */
const told = () =>
  shell(`cat /data/data/${app}/shared_prefs/told.xml 2>/dev/null | tr '\\n' ' '`).replace(
    /<\?xml.*?<map>/,
    '',
  )
const leave = async (isClosed) => {
  shell('cmd statusbar collapse')
  shell('input keyevent 3')
  await sleep(2500)
  if (!isClosed) return
  for (let i = 0; i < 25 && shell(`pidof ${app}`); i++) {
    shell(`am kill ${app}`)
    await sleep(1000)
  }
  log('closed', shell(`pidof ${app}`) || 'yes')
}
const comeBack = async (hash) => {
  const before = shell(`pidof ${app}`)
  shell(`am start -W -n ${main}`)
  await connect()
  log('was there', before === shell(`pidof ${app}`), await ask(() => location.hash))
  await until(() => Boolean(document.querySelector('.app')))
  await sleep(4000)
  if (hash && (await ask(() => location.hash)) !== hash) await go(hash)
  await sleep(1500)
}
const toastsHere = () =>
  ask(() =>
    [...document.querySelectorAll('[role="status"], [role="alert"]')].map(
      ({ textContent }) => textContent,
    ),
  )
const where = () =>
  ask(() => [
    location.hash,
    document.hidden,
    ...[...document.querySelectorAll('.pane-scroll')].map(({ scrollTop }) => scrollTop),
  ])
const flip = async (on) => {
  await until(theSwitch)
  await tap('label', 'At once from')
  for (let i = 0; i < 45; i++) {
    const state = await ask(theSwitch)
    if (state?.isOn === on && !state.isBusy) return state
    if (i % 5 === 0) log('switch', state.isOn, state.isBusy, await where(), await toastsHere())
    await sleep(1000)
    if (i !== 14 || state.isBusy) continue
    log('TAPS AGAIN')
    await tap('label', 'At once from')
  }
  throw new Error(`the switch did not turn ${on ? 'on' : 'off'}`)
}
const refresh = async () => {
  log(shell(`cmd jobscheduler run -f ${app} 1`))
  let last = ''
  for (let i = 0; i < 160; i++) {
    const state = shell(`cmd jobscheduler get-job-state ${app} 1`)
    if (state !== last) log('job', state)
    if (last.includes('active') && !state.includes('active')) break
    if (i > 30 && !state.includes('active')) break
    last = state
    await sleep(400)
  }
  await sleep(1000)
}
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

for (let i = 0; i < 30 && !shell('ping -c 1 -W 1 10.0.2.2 2>&1').includes('1 received'); i++)
  await sleep(1000)
log('Play services', shell('dumpsys package com.google.android.gms | grep versionName | head -1'))
await step('the server is ready', async () => {
  await post('/api/setup', { name: 'Ada', password: 'correct horse battery', code: 'ABCD1234' })
  await call('settings.update', { notifications: { quiet: false, enabled: false } })
  await call('feeds.add', { url: 'http://10.0.2.2:8090/feed.xml' })
  await call('rules.save', {
    kind: 'alert',
    name: 'Rockets',
    spec: { terms: ['rocket'], maxPerDay: 20 },
  })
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
  await tap('label', 'At once from')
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
  log(
    shell(`cat /data/data/${app}/shared_prefs/push.xml`)
      .replace(/fcm\/send\/[^&]*/, 'fcm/send/…')
      .slice(0, 700),
  )
  check(state.text.includes('Google'), 'the service has no name')
  log(await call('accounts.devices'))
})
await step('an alert arrives while the app is out of sight', async () => {
  await leave()
  const since = await publish(
    'A rocket leaves the harbour',
    'It flies to the moon &amp; back. Größe: 12 m, 東京.',
  )
  log('seconds', await arrives('leaves the harbour', since, 180), shown())
  await sleep(1000)
  log(told())
  check(/name="server"/.test(told()), 'it did not come from the server')
  shell('cmd statusbar expand-notifications')
  await snap('p3-alert', 1500)
})
await step('an alert arrives while the app is closed', async () => {
  await leave(true)
  check(!shell(`pidof ${app}`), 'Android keeps the app')
  adb(['logcat', '-c'])
  const since = await publish('Another rocket comes home', 'It lands in the sea.')
  log('seconds', await arrives('comes home', since, 120), shown())
  log(
    adb(['logcat', '-d'])
      .split('\n')
      .filter((line) => /AndroidRuntime|FATAL|flugpost.*(rror|xception)/i.test(line))
      .slice(-15),
  )
  shell('cmd statusbar expand-notifications')
  await snap('p4-closed', 1500)
  shell('cmd statusbar collapse')
})
await step('the phone itself does not tell it again', async () => {
  shell('service call notification 1')
  const before = shown().length
  // The phone looks at a feed every 30 minutes at most.
  shell('settings put global auto_time 0')
  const seconds = Number(shell('date +%s'))
  shell(`date @${seconds + 35 * 60}`)
  log('clock', shell('date'))
  await refresh()
  log(before, shown(), told())
  shell(`date @${seconds + 20}; settings put global auto_time 1`)
  log('clock', shell('date'))
  check(/name="phone"/.test(told()), 'the phone found nothing')
  check(!shown().some((line) => /comes home|harbour/.test(line)), 'the phone told it again')
})
await step('a tap opens an article that the phone does not have yet', async () => {
  await leave(true)
  const since = await publish('A rocket of paper', 'Children fold it in the park.')
  log('seconds', await arrives('of paper', since, 120))
  shell('cmd statusbar expand-notifications')
  await sleep(2000)
  await press(/A rocket of paper/)
  await connect()
  for (let i = 0; i < 30; i++) {
    const place = await ask(() => [
      location.hash,
      document.querySelector('.reader, .page-inner')?.textContent.slice(0, 100),
    ]).catch(() => undefined)
    log(place)
    if (place?.[1]?.includes('Children fold')) break
    await sleep(700)
  }
  await snap('p5-article', 1000)
  check(
    await ask(() => document.body.textContent.includes('Children fold')),
    'the article is not there',
  )
})
await step('with the app open, it makes no sound', async () => {
  const since = await publish('A rocket over the open app', 'Everyone looks up.')
  log('seconds', await arrives('over the open app', since, 120))
  const record =
    shell('dumpsys notification --noredact')
      .split('NotificationRecord(')
      .find((part) => part.includes('over the open app')) ?? ''
  log(
    record.match(
      /groupAlertBehavior=\S+|mGroupAlertBehavior=\S+|flags=\S+|shouldPost\S+|isInterruptive=\S+|mSilent\S*|silent\S*|groupKey=\S+/gi,
    ),
  )
  await snap('p5-open')
})
await step('without a network: says so, and tries again', async () => {
  await leave(true)
  const since = await publish('A rocket under the ground', 'Nobody has a signal there.')
  log('seconds', await arrives('under the ground', since, 120))
  shell('cmd connectivity airplane-mode enable; svc wifi disable; svc data disable')
  await sleep(4000)
  shell('cmd statusbar expand-notifications')
  await sleep(2000)
  await press(/A rocket under the ground/)
  await connect()
  await sleep(6000)
  log(
    await ask(() => [
      location.hash,
      document.querySelector('.reader, .page-inner')?.textContent.slice(0, 160),
    ]),
  )
  await snap('p5-offline')
  shell('cmd connectivity airplane-mode disable; svc wifi enable; svc data enable')
  for (let i = 0; i < 30 && !shell('ping -c 1 -W 1 10.0.2.2 2>&1').includes('1 received'); i++)
    await sleep(1000)
  await sleep(2000)
  if (
    await ask(() =>
      [...document.querySelectorAll('.reader button')].some(
        ({ textContent }) => textContent === 'Try again',
      ),
    )
  )
    await tap('.reader button', 'Try again')
  await until(() => document.body.textContent.includes('Nobody has a signal'))
})
await step('starting without a network does not end it', async () => {
  shell('cmd connectivity airplane-mode enable; svc wifi disable; svc data disable')
  await sleep(3000)
  await open()
  await sleep(8000)
  shell('cmd connectivity airplane-mode disable; svc wifi enable; svc data enable')
  for (let i = 0; i < 30 && !shell('ping -c 1 -W 1 10.0.2.2 2>&1').includes('1 received'); i++)
    await sleep(1000)
  await leave()
  const since = await publish('A rocket after the tunnel', 'It is bright again.')
  log('seconds', await arrives('after the tunnel', since, 240), told())
})
await step('new articles: the server tells, and the phone does not', async () => {
  await call('settings.update', { notifications: { enabled: true, everyMinutes: 15 } })
  await call('rules.remove', { id: (await call('rules.list'))[0].id }).catch(({ message }) =>
    log(message),
  )
  await comeBack()
  await ask(() => dispatchEvent(new Event('focus')))
  await sleep(5000)
  await leave()
  const since = await publish('Quiet words about ships', 'No alert for these.')
  log('seconds', await arrives('new article', since, 120), shown())
  await refresh()
  log(shown(), shell(`cat /data/data/${app}/shared_prefs/push.xml`).match(/<long[^>]*>/g))
  check(shown().filter((line) => /new article/.test(line)).length === 1, 'the phone told the same')
  shell('cmd statusbar expand-notifications')
  await snap('p6-news', 1500)
  shell('cmd statusbar collapse')
})
await step('turning it off stops everything', async () => {
  await call('rules.save', {
    kind: 'alert',
    name: 'More rockets',
    spec: { terms: ['rocket'], maxPerDay: 20 },
  }).catch(({ message }) => log(message))
  await comeBack('#/settings/notifications')
  log(await flip(false))
  log('left', shell(`cat /data/data/${app}/shared_prefs/push.xml`))
  await leave()
  await publish('A rocket that nobody hears', 'Silence.')
  await sleep(75_000)
  log(shown())
  check(!shown().some((line) => line.includes('nobody hears')), 'it came')
})
await step('with ntfy instead of Google', async () => {
  const { existsSync } = await import('node:fs')
  if (!existsSync('build/ntfy.apk')) return log('there is no ntfy')
  log(adb(['install', '-r', 'build/ntfy.apk'], 120_000).trim())
  shell('pm grant io.heckel.ntfy android.permission.POST_NOTIFICATIONS')
  shell('monkey -p io.heckel.ntfy -c android.intent.category.LAUNCHER 1')
  await sleep(9000)
  await snap('p7-ntfy')
  await comeBack('#/settings/notifications')
  const state = await flip(true)
  log(state)
  await snap('p7-on')
  check(/ntfy/.test(state.text), 'it is not ntfy')
  await leave()
  const since = await publish('A rocket by another way', 'Without Google.')
  log('seconds', await arrives('by another way', since, 120), told())
  log('uninstall', adb(['uninstall', 'io.heckel.ntfy']).trim())
  await refresh()
  await comeBack('#/settings/notifications')
  await sleep(3000)
  log(await until(theSwitch))
  check(!(await ask(theSwitch)).isOn, 'it is still on without ntfy')
})
await step('a phone that is signed out hears nothing more', async () => {
  await flip(true)
  const devices = await call('accounts.devices')
  for (const { id, kind } of devices)
    if (kind === 'device') await call('accounts.removeDevice', { id })
  await leave()
  await publish('A rocket for a lost phone', 'Silence again.')
  await sleep(75_000)
  log(shown())
  check(!shown().some((line) => line.includes('lost phone')), 'it came')
})
log('the feed was asked', asked, 'times')
void back
finish()
