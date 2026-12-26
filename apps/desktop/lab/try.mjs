// Goes through the Android app in an emulator, as a person does it, and takes pictures.
import {
  app,
  ask,
  back,
  check,
  fill,
  film,
  finish,
  go,
  log,
  open,
  placeOf,
  setPatience,
  shell,
  sleep,
  snap,
  step,
  swipe,
  tap,
  until,
} from './device.mjs'

/** Android has a thin bar for gestures or three buttons, which are twice as high. */
const setBar = async (name) => {
  // Soon after its start Android sometimes ignores the first try.
  for (let attempt = 0; attempt < 10; attempt++) {
    for (const other of ['threebutton', 'gestural'])
      shell(
        `cmd overlay ${other === name ? 'enable-exclusive --category' : 'disable'} com.android.internal.systemui.navbar.${other}`,
      )
    await sleep(2000)
    // The height in pixels, which says more than the setting: the bar itself changes later.
    const bar = shell('dumpsys window | grep "type=navigationBars" | head -1')
    const [top, bottom] = [...bar.matchAll(/\[\d+,(\d+)\]/g)].map(([, edge]) => Number(edge))
    log('navigation', name, bottom - top)
    // Android 15 says it in another way.
    if (!bar.includes('['))
      if (shell('settings get secure navigation_mode') === (name === 'threebutton' ? '0' : '2'))
        return
    if (bottom - top > 0 && bottom - top > 90 === (name === 'threebutton')) return
  }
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
    await setBar(bar)
    // Android makes a window anew for this, and then the page would forget what was chosen.
    await sleep(6000)
    await open()
    await tap('.page-inner button', 'Culture')
    await sleep(1500)
    const { bar: height, room } = await aboveBar()
    log('bar', height, 'room above it', room)
    await snap(`a0-${bar}`)
    check(height > (bar === 'threebutton' ? 40 : 10), 'the bar has the wrong height')
    check(room >= 0, 'the button lies below the bar')
    // The finger of a person hits the button, and not the bar. When the emulator is slow, it holds and has to try again.
    const isChosen = () =>
      [...document.querySelectorAll('.page-inner button')].at(-1).textContent.includes('Add')
    for (let attempt = 0; attempt < 4 && (await ask(isChosen)); attempt++) {
      const { x, y } = await placeOf('.page-inner button', 'Culture')
      shell(`input tap ${x} ${y}`)
      await sleep(1500)
    }
    check(!(await ask(isChosen)), 'the button did nothing')
    await tap('.page-inner button', 'Continue')
    await until(() => document.querySelector('.page-inner')?.textContent.includes('Choose a look'))
    await sleep(1000)
    await snap(`a0-${bar}-look`)
    check((await aboveBar()).room >= 0, 'the button on the second page lies below the bar')
  })
// Android 17 goes through everything else with the three buttons, the others with gestures.
if (Number(shell('getprop ro.build.version.sdk')) >= 37) await setBar('threebutton')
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
  const website = 'http://10.0.2.2:8082/'
  shell(`input text ${website}`)
  // A slow emulator loses letters.
  await sleep(2500)
  if ((await ask(() => document.activeElement.value)) !== website) {
    log('typed again', await ask(() => document.activeElement.value))
    await ask(() => document.activeElement.select())
    shell(`input text ${website}`)
    await sleep(4000)
  }
  const { height, field } = await ask(() => ({
    height: innerHeight,
    field: document.activeElement.getBoundingClientRect().bottom,
  }))
  log('with the keyboard', { height, field })
  await snap('a2-keyboard')
  check(field <= height, 'the keyboard lies on the field')
  shell('input keyevent 66')
  setPatience(150)
  await until(() => document.querySelector('.page-inner')?.textContent.includes('Harbour Times'))
  setPatience(40)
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
  await sleep(2000)
  // On a busy emulator, the end of a tap comes so late that it holds the article.
  if (await ask(() => Boolean(document.querySelector('dialog[open]')))) {
    log('HELD instead of tapped')
    back()
    await sleep(1500)
    await tap('#main a[href*="home/"]', 'Paulo')
  }
  await until(() => Boolean(document.querySelector('.reader-text')))
  await snap('a5-article', 2500)
  // It comes by itself, or on demand when a setting says so.
  if (await ask(() => Boolean(document.querySelector('[data-whole]')))) await tap('[data-whole]')
  await until(() => document.querySelector('.reader-text').textContent.includes('Absatz 9'))
  await snap('a6-whole', 1500)
  back()
  await until(() => !document.querySelector('.reader'))
})

setPatience(40)
fill()

await step('opens with news', async () => {
  await open()
  await until(() => Boolean(document.querySelector('.home a')))
  // First it shows what it kept of the start before, which had other settings.
  await until(() => document.documentElement.dataset.theme === 'altitude')
})
/** Each movement of an article says so there, see glide.ts. After a failure, the app has started again. */
const countMoves = () =>
  ask(() => {
    if (window.moves !== undefined) return window.moves
    window.moves = 0
    new MutationObserver(() => {
      if (document.documentElement.dataset.glide) window.moves++
    }).observe(document.documentElement, { attributeFilter: ['data-glide'] })
    return 0
  })
for (const [theme, mode] of [
  ['Airship', 'Light'],
  ['Airship', 'Dark'],
  ['Altitude', 'Light'],
  ['Night market', 'Dark'],
  ['Station', 'Light'],
  ['Archive', 'Light'],
  // These are downloaded first, as Altitude above.
  ['Globe', 'Light'],
  ['Circuit', 'Dark'],
  ['Data center', 'Light'],
  ['Data center', 'Dark'],
]) {
  const name = `${theme.split(' ')[0].toLowerCase()}-${mode.toLowerCase()}`
  await step(`${theme}, ${mode}: into an article and back`, async () => {
    await go('#/settings/appearance')
    await placeOf('.theme-card', theme)
    log(
      'note',
      await ask(
        (theme) =>
          [...document.querySelectorAll('.theme-card')]
            .find((card) => card.textContent.trim().startsWith(theme))
            ?.querySelector('.theme-note')?.textContent,
        theme,
      ),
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
      (id) => document.documentElement.dataset.theme === id,
      theme.toLowerCase().replace(' ', '-'),
    )
    await go('#/home')
    await snap(`b-${name}-home`, 2500)
    if (mode === 'Light')
      await film(`p-${name}`, 9, async () => {
        const { width, height } = await ask(() => ({
          width: innerWidth * devicePixelRatio,
          height: innerHeight * devicePixelRatio,
        }))
        const move = (from, to, steps) =>
          swipe(width / 2, height * from, width / 2, height * to, steps)
        const top = () => ask(() => Math.round(document.querySelector('.home').scrollTop))
        // A slow emulator shows some seconds later what the finger did.
        const moveFrom = async (before, ...way) => {
          await move(...way)
          for (let i = 0; i < 12 && (await top()) === before; i++) await sleep(500)
          await sleep(1200)
          return top()
        }
        await ask(() => {
          window.touches = []
          if (window.isListening) return
          window.isListening = true
          for (const type of [
            'touchstart',
            'touchmove',
            'touchend',
            'touchcancel',
            'scroll',
            'click',
          ])
            addEventListener(
              type,
              ({ target }) => window.touches.push(`${type} ${target.className ?? ''}`.slice(0, 40)),
              { capture: true, passive: true },
            )
        })
        const above = await ask(() => {
          const at = document.elementFromPoint(innerWidth / 2, innerHeight * 0.7)
          return [at?.className, document.querySelectorAll('.veil, .flight, .leaving').length]
        })
        let first = await moveFrom(0, 0.7, 0.45, 12)
        if (first < 50) {
          // While the emulator is busy, it can swallow most of the movements.
          log('LOST', above, await ask(() => window.touches.slice(0, 30)))
          await ask(() => document.querySelector('.home').scrollTo(0, 0))
          await sleep(2000)
          first = await moveFrom(0, 0.7, 0.45, 12)
        }
        await snap(`p-${name}`, 500)
        let far = await moveFrom(first, 0.7, 0.3, 5)
        if (far === first) far = await moveFrom(first, 0.7, 0.3, 5)
        const last = await moveFrom(far, 0.3, 0.8, 5)
        log('Home at', first, far, last)
        check(Math.max(first, far) > 50, 'Home did not scroll')
      })
    await ask(() => document.querySelector('.home').scrollTo(0, 0))
    await sleep(600)
    const before = await countMoves()
    // One of the smaller stories below as well for the airship, which then changes its billboard.
    const stories =
      theme === 'Airship' && mode === 'Light'
        ? ['.deck-lead a[href*="home/"], .deck-board', '.deck-cards a[href*="home/"]']
        : ['#main a[href*="home/"]']
    await film(`c-${name}`, stories.length * 7 + 2, async () => {
      for (const story of stories) {
        await ask(() => {
          window.touches = []
          for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click'])
            document.addEventListener(
              type,
              (event) =>
                window.touches.push([
                  type,
                  Math.round(event.timeStamp),
                  Math.round(performance.now()),
                ]),
              { capture: true, once: true },
            )
        })
        await tap(story)
        const isHeld = await until(() =>
          document.querySelector('dialog[open]')
            ? 'held'
            : document.querySelector('.reader-text') && 'opened',
        )
        if (isHeld === 'held') {
          log('HELD instead of tapped', await ask(() => window.touches))
          back()
          await until(() => !document.querySelector('dialog[open]'))
          await tap(story)
          await until(() => Boolean(document.querySelector('.reader-text')))
        }
        await sleep(2200)
        if (story === stories[0]) await snap(`b-${name}-article`)
        back()
        await until(() => !document.querySelector('.reader'))
        await sleep(1200)
      }
    })
    const moves = (await ask(() => window.moves)) - before
    log(theme, mode, 'transitions', moves, 'of', stories.length * 2)
    log('too much to draw', shell('logcat -d | grep -c "tile memory limits" || true'))
    check(moves === stories.length * 2, 'a transition is missing')
    const left = await ask(() => document.querySelectorAll('.flight, .leaving, .veil').length)
    check(left === 0, 'a transition left something behind')
  })
}
await step('divides words by itself, which justified titles need', async () => {
  const found = await ask(async () => {
    const lines = (lang, hyphens, word) => {
      const box = document.createElement('div')
      box.lang = lang
      box.textContent = word
      box.style.cssText = `position:fixed;width:6em;hyphens:${hyphens};font:16px sans-serif`
      document.body.append(box)
      const height = box.getBoundingClientRect().height
      box.remove()
      return Math.round(height / 18)
    }
    const words = { de: 'Bundesverfassungsgericht', en: 'internationalization' }
    // The dictionaries of Android come a moment after the first question.
    for (const [lang, word] of Object.entries(words)) lines(lang, 'auto', word)
    await new Promise((done) => setTimeout(done, 1500))
    return Object.entries(words).map(([lang, word]) => [
      lang,
      lines(lang, 'manual', word),
      lines(lang, 'auto', word),
    ])
  })
  log('lines without and with dividing', found)
  check(
    found.every(([, without, divided]) => divided > without),
    'the WebView does not divide words',
  )
})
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
      await swipe(x, from, x, to)
      await sleep(900)
    }
  })
  let top = await ask(() => document.querySelector('.list > .pane-scroll').scrollTop)
  log('list at', top, 'frames', await ask(() => window.frames_.length))
  if (top <= 200)
    log(
      'its way',
      await ask(() => window.frames_.filter(([, at], i) => at !== window.frames_[i - 1]?.[1])),
    )
  if (top <= 200) {
    // On a busy emulator, the steps of a finger arrive all at once, and Chrome lets the list roll the other way.
    await swipe(x, from, x, to)
    await sleep(1500)
    top = await ask(() => document.querySelector('.list > .pane-scroll').scrollTop)
    log('after one more', top)
  }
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
  await swipe(at, y, at, y, 0)
  await until(() => Boolean(document.querySelector('.reader-text')))
  await sleep(1500)
  await swipe(x, from, x, to)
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
await step('swipes an article and holds it for its menu', async () => {
  await go('#/unread')
  await until(() => document.querySelectorAll('.list a[href*="unread/"]').length > 3)
  await sleep(1500)
  const { x, y } = await placeOf('.list a[href*="unread/"]')
  const rows = () =>
    ask(() =>
      [...document.querySelectorAll('.list a[href*="unread/"]')]
        .slice(0, 3)
        .map((row) => [row.className, row.textContent.slice(0, 40)]),
    )
  log('before', await rows())
  await snap('t0-list')
  await swipe(x - 200, y, x + 420, y)
  await snap('t1-swiped', 1200)
  log('after a swipe', await rows())
  await snap('t1-swiped-later', 2500)
  shell(`input swipe ${x} ${y} ${x} ${y} 900`)
  await until(() => Boolean(document.querySelector('dialog[open]')))
  await snap('t2-held', 1200)
  log(
    'menu',
    await ask(() => [
      document.querySelector('dialog[open]').textContent.slice(0, 200),
      String(getSelection()),
      location.hash,
    ]),
  )
  back()
  await until(() => !document.querySelector('dialog[open]'))
  check((await ask(() => location.hash)) === '#/unread', 'the menu left the list')
  await go('#/')
  await sleep(2500)
  const home = await placeOf('.home a[href*="home/"]')
  shell(`input swipe ${home.x} ${home.y} ${home.x} ${home.y} 900`)
  await until(() => Boolean(document.querySelector('dialog[open]')))
  await snap('t3-held-home', 1200)
  back()
  // On a slow emulator, the press would otherwise come after the next step has begun.
  await until(() => !document.querySelector('dialog[open]'))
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
  // The first press puts the keyboard away.
  for (const isDone of [() => innerHeight > 700, () => !document.querySelector('.chat-panel')]) {
    back()
    await until(isDone)
    await sleep(600)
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
  const seen = []
  for (const night of ['no', 'yes', 'no', 'yes']) {
    shell(`cmd uimode night ${night}`)
    await sleep(2500)
    seen.push(await ask(() => document.documentElement.dataset.mode))
  }
  log('mode', seen)
  check(`${seen}` === 'light,dark,light,dark', 'the page does not follow Android')
  await go('#/feeds')
  await until(() => document.querySelector('#main').textContent.includes('Hafenpost'))
  await snap('f1-night', 4000)
})
await step('opens the window of a service, and the back button closes it', async () => {
  await go('#/feeds/discover')
  for (const name of ['Google News', 'YouTube']) {
    await tap('.services button', name)
    const height = await until(
      () => document.querySelector('dialog[open]')?.getBoundingClientRect().height,
    )
    log(name, 'opened a window as high as', height)
    await snap(`h-${name.slice(0, 3).toLowerCase()}`, 700)
    back()
    // The first press may only put the keyboard away.
    await sleep(1500)
    if (await ask(() => Boolean(document.querySelector('dialog[open]')))) back()
    await until(() => !document.querySelector('dialog[open]'))
  }
})
await step('shows a short message above the tabs, and takes the change back', async () => {
  const unread = () => ask(() => document.querySelector('.filter[aria-current]')?.textContent)
  for (const theme of ['Night market', 'Archive', 'Altitude']) {
    await go('#/settings/appearance')
    await tap('.theme-card', theme)
    await sleep(2500)
    await go('#/unread')
    await until(() => document.querySelectorAll('.list a[href*="unread/"]').length > 3)
    await sleep(1500)
    log(theme, 'before', await unread())
    await tap('[data-mark-all]')
    // When a lot of it is old, a menu asks how much.
    const next = await until(() =>
      document.querySelector('.toast') ? 'toast' : document.querySelector('dialog[open]') && 'menu',
    )
    if (next === 'menu') await tap('dialog[open] [role="menuitem"]')
    await until(() => Boolean(document.querySelector('.toast')))
    await snap(`g-message-${theme.split(' ')[0].toLowerCase()}`, 700)
    log(
      theme,
      await unread(),
      await ask(() => {
        const [toast, tabs] = ['.toast', '.tabs'].map((name) =>
          document.querySelector(name).getBoundingClientRect(),
        )
        return { text: document.querySelector('.toast').textContent, room: tabs.top - toast.bottom }
      }),
    )
    await tap('.toast-button', 'Undo')
    await sleep(1500)
    log('after going back', await unread())
  }
})
await step('marks the theme that was chosen', async () => {
  await go('#/settings/appearance')
  for (const name of ['Station', 'Night market', 'Archive', 'Airship', 'Altitude', 'Globe']) {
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
finish()
