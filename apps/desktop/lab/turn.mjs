// Goes through what depends on the libraries of Android: the symbols in the bars, the start picture, films and turning.
import {
  adb,
  app,
  ask,
  back,
  check,
  connect,
  fill,
  film,
  finish,
  go,
  log,
  open,
  shell,
  sleep,
  snap,
  step,
  until,
} from './device.mjs'

/** Dark symbols above and below, as the window of the app wants them. */
const bars = () => {
  const windows = shell('dumpsys window windows').split(/\n(?=\s*Window #)/)
  const mine = windows.find((part) => part.includes(`${app}/`) && !part.includes('Splash'))
  const wish = mine?.match(/apr=([A-Z_ ]*)/)?.[1] ?? ''
  return [/LIGHT_STATUS_BARS/.test(wish), /LIGHT_NAVIGATION_BARS/.test(wish)]
}
const areBarsThere = () =>
  shell(
    'dumpsys window | grep -iE "type=statusBars|type=ITYPE_STATUS_BAR|mType=statusBars" | head -4',
  )
const turn = async (way, wait = 2500) => {
  shell(`settings put system user_rotation ${way}`)
  await sleep(wait)
}
const size = () => ask(() => [innerWidth, innerHeight])
const choose = async (theme, mode) => {
  await go('#/settings/appearance')
  // The cards of the themes come a moment after the rest of the page.
  await until(
    (theme) =>
      [...document.querySelectorAll('label, button')].some((element) =>
        element.textContent.trim().startsWith(theme),
      ),
    theme,
  )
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
    (id, mode) =>
      document.documentElement.dataset.theme === id &&
      document.documentElement.dataset.mode === mode,
    theme.toLowerCase().replace(' ', '-'),
    mode.toLowerCase(),
  )
  await sleep(3000)
}

shell('settings put system accelerometer_rotation 0')
shell('settings put secure immersive_mode_confirmations confirmed')
fill()
await step('opens with news', async () => {
  await open()
  await until(() => Boolean(document.querySelector('.home a')))
})
for (const [theme, mode] of [
  ['Station', 'Light'],
  ['Airship', 'Dark'],
])
  await step(`${theme}, ${mode}: the symbols keep their color when the phone turns`, async () => {
    await choose(theme, mode)
    await go('#/home')
    await sleep(2500)
    const before = bars()
    log('dark symbols', before, await size())
    await snap(`t-${mode}-0`)
    check(before[0] === (mode === 'Light'), 'they are wrong from the beginning')
    for (const way of [1, 0, 3, 0]) {
      await turn(way, 4000)
      const now = bars()
      log('turned', way, now, await size())
      await snap(`t-${mode}-${way}-after`)
      check(`${now}` === `${before}`, `other symbols after turning to ${way}`)
    }
  })
await step('Light: from the start picture to the app', async () => {
  await choose('Station', 'Light')
  shell(`am force-stop ${app}`)
  await sleep(1500)
  await film('s-start', 9, async () => {
    shell(
      `am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${app}/.MainActivity`,
    )
  })
  await connect()
  await until(() => Boolean(document.querySelector('.home a')))
  await sleep(1500)
  log('dark symbols', bars())
  await snap('s-started')
  check(bars()[0], 'light symbols on a light page')
})
const watch = async () => {
  await go('#/home')
  await ask(() => document.querySelector('#main a[href*="home/"]').click())
  await until(() => Boolean(document.querySelector('.reader-text')))
  await sleep(1500)
  await ask(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 })
    const paint = canvas.getContext('2d')
    const painting = setInterval(() => {
      paint.fillStyle = `hsl(${performance.now() % 360} 80% 50%)`
      paint.fillRect(0, 0, 640, 360)
    }, 100)
    const type = 'video/webm;codecs=vp8'
    const recorder = new MediaRecorder(canvas.captureStream(10), { mimeType: type })
    const parts = []
    recorder.ondataavailable = ({ data }) => parts.push(data)
    const isOver = new Promise((done) => {
      recorder.onstop = done
    })
    recorder.start()
    await new Promise((done) => setTimeout(done, 5000))
    recorder.stop()
    await isOver
    clearInterval(painting)
    const film = Object.assign(document.createElement('video'), { controls: true, loop: true })
    film.src = URL.createObjectURL(new Blob(parts, { type: 'video/webm' }))
    document.querySelector('.reader-text').prepend(film)
    await film.play()
  })
  await sleep(1000)
}
const isLarge = () => ask(() => Boolean(document.fullscreenElement))
await step('a film on the whole screen, turned, and back', async () => {
  await watch()
  const place = await ask(() => location.hash)
  const [before, small] = [bars(), await size()]
  await ask(() => document.querySelector('.reader-text video').requestFullscreen())
  await sleep(3000)
  await snap('v1-large')
  log('large', await isLarge(), await size(), areBarsThere())
  check(await isLarge(), 'it stayed small')
  await turn(1, 4000)
  await snap('v2-turned')
  log('turned', await isLarge(), await size())
  check(await isLarge(), 'turning ended it')
  await turn(0, 4000)
  back()
  await sleep(3000)
  await snap('v3-small')
  log('small', await isLarge(), await size(), bars(), areBarsThere())
  check(!(await isLarge()), 'it stayed large')
  check((await ask(() => location.hash)) === place, 'it left the article as well')
  check(`${await size()}` === `${small}`, 'the page has another size than before')
  check(`${bars()}` === `${before}`, 'other symbols than before')
})
await step('a film on the whole screen, away and back', async () => {
  if (!(await ask(() => Boolean(document.querySelector('.reader-text video'))))) await watch()
  await ask(() => document.querySelector('.reader-text video').requestFullscreen())
  await sleep(2500)
  shell('input keyevent 3')
  await sleep(3000)
  shell(
    `am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${app}/.MainActivity`,
  )
  await sleep(4000)
  await snap('v4-again')
  log('again', await isLarge(), await size())
  if (await isLarge()) back()
  await sleep(2500)
  await snap('v5-small')
  check(!(await isLarge()), 'it stayed large')
  check(await ask(() => Boolean(document.querySelector('.reader-text'))), 'the article is gone')
})
await step('many quick turns', async () => {
  await go('#/home')
  const before = shell(`pidof ${app}`)
  adb(['logcat', '-c', '-b', 'crash'])
  for (let i = 0; i < 24; i++) await turn([1, 0, 3, 0][i % 4], 600)
  await sleep(6000)
  const after = shell(`pidof ${app}`)
  log('process', before, after, shell('logcat -d -b crash | tail -5'))
  log('not responding', shell(`logcat -d -b events | grep am_anr | tail -3 || true`))
  await snap('q-turned')
  check(before === after, 'the app has ended')
  await until(() => Boolean(document.querySelector('.home a')))
  log('dark symbols', bars(), await size())
  check(bars()[0], 'light symbols on a light page')
})
finish()
