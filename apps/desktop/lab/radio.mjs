// A podcast with the screen off: a tunnel, a call, a long pause, the buttons of headphones, and a text read beside it.
import {
  adb,
  app,
  ask,
  check,
  connect,
  fill,
  finish,
  leave,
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
const site = (path) => fetch(`http://127.0.0.1:8081${path}`)
const card = () => {
  const part = shell('dumpsys media_session')
    .split(/\n(?= *\S+ io\.github)/)
    .find((part) => part.includes(`package=${app}`))
  const [, state, position] =
    part?.match(/state=PlaybackState \{state=(\w+)[^,]*, position=(\d+)/) ?? []
  return { state: state ?? 'nothing', position: Number(position ?? 0) }
}
const seen = () =>
  ask(() => {
    const sound = document.querySelector('.reader audio')
    return {
      at: sound?.currentTime,
      isPaused: sound?.paused,
      error: sound?.error?.code,
      page: document.visibilityState,
      gap: Math.round(window.gap ?? 0),
      shown: window.shown,
    }
  })
const press = (key) => shell(`cmd media_session dispatch ${key}`)
const off = () => shell('input keyevent 223')
const on = async () => {
  shell('input keyevent 224')
  await sleep(500)
  shell('wm dismiss-keyguard')
  shell(`am start -n ${main}`)
  await sleep(2000)
}

for (let i = 0; i < 30 && !shell('ping -c 1 -W 1 10.0.2.2 2>&1').includes('1 received'); i++)
  await sleep(1000)
fill()
shell(`pm grant ${app} android.permission.POST_NOTIFICATIONS`)
await step('plays with the screen off', async () => {
  await open()
  await until(() => Boolean(document.querySelector('.home a')))
  shell(
    `am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "Look at this: http://10.0.2.2:8082/." -n ${main}`,
  )
  await until(() => document.querySelector('.main')?.textContent.includes('Harbour Times'))
  await tap('button', 'Open')
  await until(() => location.hash.startsWith('#/feed/'))
  await sleep(2000)
  await tap('.list a[href*="feed/"]', 'Night Radio')
  await until(() => Boolean(document.querySelector('.reader audio')))
  await sleep(4000)
  await ask(() => {
    const sound = document.querySelector('.reader audio')
    sound.src = 'http://10.0.2.2:8081/radio.wav'
    // The longest time in which the page did nothing, and how often the app heard that somebody came back.
    let last = performance.now()
    window.gap = 0
    window.shown = 0
    setInterval(() => {
      window.gap = Math.max(window.gap, performance.now() - last)
      last = performance.now()
    }, 1000)
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) window.shown++
    })
    return sound.play().then(() => true)
  })
  await sleep(4000)
  off()
  await sleep(6000)
  log(card(), await seen())
  check(card().state === 'PLAYING', 'it does not play')
})
await step('goes on after a tunnel', async () => {
  const before = await seen()
  await site('/down')
  for (let i = 0; i < 6; i++) {
    await sleep(10_000)
    log('in the tunnel', card(), await seen())
  }
  const inside = await seen()
  await site('/up')
  await sleep(30_000)
  const after = await seen()
  log('before', before, 'inside', inside, 'after', after, card())
  check(card().state === 'PLAYING' && !after.isPaused, 'it stayed silent')
  check(after.at > inside.at && after.at < inside.at + 31, 'it is at another place')
})
await step('"Next" of headphones goes on by half a minute', async () => {
  const before = await seen()
  press('next')
  await sleep(4000)
  const after = await seen()
  log(before, after, card())
  check(after.at > before.at + 29, 'nothing happened')
  press('previous')
  await sleep(4000)
  const back = await seen()
  log(back)
  check(back.at < after.at, 'it did not go back')
})
await step('goes on after a call', async () => {
  const before = await seen()
  log(adb(['emu', 'gsm', 'call', '5551234']))
  await sleep(6000)
  log('it rings', card(), await seen())
  shell('input keyevent 5')
  await sleep(4000)
  await snap('r1-call')
  log('in the call', card(), await seen())
  leave()
  await sleep(100_000)
  log(card())
  adb(['emu', 'gsm', 'cancel', '5551234'])
  await sleep(10_000)
  const now = card()
  await connect()
  const after = await seen()
  log('before', before, 'after', after, now)
  check(now.state === 'PLAYING' && !after.isPaused, 'it stayed silent')
})
await step('goes on after a pause of seven minutes', async () => {
  off()
  await sleep(2000)
  press('pause')
  await sleep(3000)
  const before = await seen()
  log(card(), before)
  await ask(() => {
    window.gap = 0
    window.shown = 0
    return true
  })
  leave()
  for (let i = 0; i < 7; i++) {
    await sleep(60_000)
    log(card())
  }
  press('play')
  await sleep(5000)
  const now = card()
  log('after "play"', now)
  await connect()
  const after = await seen()
  log(before, after)
  check(now.state === 'PLAYING' && after.at > before.at + 1, 'it stayed silent')
  check(after.shown === 0, 'the app thought that somebody came back')
})
await step('stays silent after a text was read beside it', async () => {
  await on()
  await connect()
  check((await ask(() => document.visibilityState)) === 'visible', 'the app is not there')
  await tap('.reader-tools button[aria-label="More"]')
  await sleep(1000)
  await tap('[role="menuitem"]', 'Read aloud')
  await until(() => Boolean(document.querySelector('.speech')))
  await sleep(5000)
  const during = await seen()
  log('while it reads', during, card())
  check(during.isPaused, 'both at once')
  await tap('.speech button[aria-label="Stop"]')
  await sleep(5000)
  const after = await seen()
  log('after it', after, card())
  check(after.isPaused, 'the podcast began again')
  await snap('r2-after')
})
finish()
