// A podcast with the screen off: a tunnel, a call, a long pause, the buttons of headphones, and a text read beside it.
import {
  adb,
  app,
  ask,
  check,
  connect,
  fill,
  finish,
  go,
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
await step('goes on in another version of the text while the screen is off', async () => {
  const before = await seen()
  await ask(() => {
    const last = document.querySelector('.reader audio')
    const next = last.cloneNode()
    const { currentTime } = last
    last.replaceWith(next)
    next.currentTime = currentTime
    return next.play().then(() => true)
  })
  await sleep(8000)
  const after = await seen()
  log(before, after, card())
  check(card().state === 'PLAYING' && after.at > before.at + 4, 'it stayed silent')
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
const filmNow = () =>
  ask(() => {
    const film = document.querySelector('.reader video')
    return { at: film.currentTime, isPaused: film.paused, width: film.videoWidth }
  })
/** What the app has asked Android for, so that other apps are silent or go on later. */
const focus = () =>
  (
    /Audio Focus stack entries[^\n]*\n([\s\S]*?)\n\s*\n/.exec(
      `${shell('dumpsys audio')}\n\n`,
    )?.[1] ?? ''
  )
    .split('\n')
    .filter((line) => line.includes(`pack: ${app} `))
    .map((line) => /gain: \S+/.exec(line)?.[0])
/** After a step that failed, the app starts anew and shows Home. */
const inArticle = async () => {
  if (await ask(() => Boolean(document.querySelector('.reader-text')))) return
  await go('#/unread')
  await tap('.list a[href]')
  await until(() => Boolean(document.querySelector('.reader-text')))
  await sleep(1500)
}
const readAloud = async () => {
  await tap('.reader-tools button[aria-label="More"]')
  await sleep(1000)
  await tap('[role="menuitem"]', 'Read aloud')
  await until(() => Boolean(document.querySelector('.speech')))
  await sleep(5000)
}
await step('a film stays silent too, also when the voice only pauses', async () => {
  await inArticle()
  await ask(async () => {
    document.querySelector('.reader audio')?.remove()
    const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 })
    const paint = canvas.getContext('2d')
    const painting = setInterval(() => {
      paint.fillStyle = `hsl(${performance.now() % 360} 80% 50%)`
      paint.fillRect(0, 0, 320, 180)
    }, 100)
    const studio = new AudioContext()
    const tone = studio.createOscillator()
    const out = studio.createMediaStreamDestination()
    tone.connect(out)
    tone.start()
    const tracks = [canvas.captureStream(10), out.stream].flatMap((one) => one.getTracks())
    const type = 'video/webm;codecs=vp8,opus'
    const recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: type })
    const parts = []
    recorder.ondataavailable = ({ data }) => parts.push(data)
    const isOver = new Promise((done) => {
      recorder.onstop = done
    })
    recorder.start()
    await new Promise((done) => setTimeout(done, 8000))
    recorder.stop()
    await isOver
    clearInterval(painting)
    await studio.close()
    const film = Object.assign(document.createElement('video'), { controls: true, loop: true })
    film.src = URL.createObjectURL(new Blob(parts, { type: 'video/webm' }))
    document.querySelector('.reader-text').prepend(film)
    await film.play()
    return true
  })
  await sleep(3000)
  const before = await filmNow()
  log('the film', before, focus())
  check(!before.isPaused && before.width > 0, 'the film does not play')
  await readAloud()
  const during = await filmNow()
  log('while it reads', during, focus())
  check(during.isPaused, 'both at once')
  await tap('.speech button[aria-label="Pause"]')
  await sleep(4000)
  const paused = await filmNow()
  log('the voice pauses', paused, focus())
  check(paused.isPaused, 'the film began again')
  await tap('.speech button[aria-label="Stop"]')
  await sleep(3000)
  const after = await filmNow()
  check(after.isPaused, 'the film began again at the end')
})
await step('gives the sound back to other apps when the voice pauses', async () => {
  await inArticle()
  await ask(() => {
    document.querySelector('.reader video')?.remove()
    return true
  })
  await sleep(2000)
  log('nothing plays', focus())
  await readAloud()
  const during = focus()
  await tap('.speech button[aria-label="Pause"]')
  await sleep(3000)
  const paused = focus()
  await tap('.speech button[aria-label="Stop"]')
  log('while it reads', during, 'paused', paused)
  check(
    during.some((gain) => gain.includes('TRANSIENT')),
    'other apps lose the sound for good',
  )
  check(paused.length === 0, 'it keeps the sound')
})
await step('waits for a connection, and says so', async () => {
  await inArticle()
  shell('cmd connectivity airplane-mode enable')
  await sleep(6000)
  log('is online', await ask(() => navigator.onLine))
  await ask(() => {
    // As in Content.tsx. Another one would load by itself, and so fail again and again.
    const sound = Object.assign(document.createElement('audio'), {
      controls: true,
      preload: 'none',
    })
    sound.src = 'http://10.0.2.2:8081/radio.wav?later'
    document.querySelector('.reader-text').prepend(sound)
    sound.play().catch(() => {})
    return true
  })
  await sleep(3000)
  await snap('r3-waits')
  const says = await ask(() => document.body.textContent.includes('It plays as soon as there is'))
  log(says, await seen(), card())
  shell('cmd connectivity airplane-mode disable')
  check(says, 'it does not say so')
  let state = await seen()
  for (let turn = 0; turn < 30 && !(state.at > 1); turn++) {
    await sleep(2000)
    state = await seen()
  }
  log('with a connection', state, card())
  check(state.at > 1 && !state.isPaused, 'it stayed silent')
})
finish()
