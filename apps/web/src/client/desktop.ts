import { messageOf } from '@flugpost/app/data'
import { earlyClient } from '@flugpost/app/front'
import { isFree, onWifi, waitsForWifi } from '@flugpost/app/pictures'
import { sayInParts, setVoice } from '@flugpost/app/speech'
import { toast } from '@flugpost/app/toast'
import type { Client } from '@flugpost/core'
import { storageTrouble } from '@flugpost/core/db'
import { type InvokeArgs, type InvokeOptions, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { openUrl } from '@tauri-apps/plugin-opener'
import { arrive } from '../app/arrivals.ts'
import { platform, setPlatform } from '../app/platform.ts'
import { readRoute } from '../app/router.ts'
import { isIphone, shell } from '../app/shell.ts'
import { look, mode } from '../app/theme.ts'
import { wait } from '../app/wait.ts'
import { followTimeZone } from '../app/zone.ts'
import { saveDraft } from '../reading/draft.ts'
import { damage } from './damage.ts'
import { startWorker } from './engine.ts'
import { closeFront, keepFront, openFront } from './front.ts'
import { onWork, report, startPhone, takePath } from './phone.ts'
import { fetchOut } from './proxy.ts'
import { inTurn, takeChanges, workAndTell } from './tell.ts'

const isPhone = Boolean(shell)
const openLink = (address: string) => {
  if (!/^(https?|mailto|obsidian):/i.test(address)) return
  if (isPhone) platform().openLink?.(address)
  else void openUrl(address)
}

/** When this window was left the last time. */
let leftAt = 0
document.addEventListener('visibilitychange', () => {
  if (document.hidden) leftAt = Date.now()
})
/** The engine asks for this in its worker, which cannot see it. All other commands go to the app. */
const wasAway = ({ since }: { since: number }) => document.hidden || leftAt >= since

/** The engine with its clock. The next start of the app begins with what is on Home a moment after each change. */
async function startEngine(): Promise<Client> {
  const { client, tick, prune, receive } = await startWorker(
    isPhone ? 'phone' : 'desktop',
    async (command, args, options) =>
      command === 'was_away'
        ? wasAway(args as { since: number })
        : invoke(command, args as InvokeArgs, options as InvokeOptions),
  )
  /** Whether something has changed since Home was kept. */
  let isBehind = true
  /** On a phone, photos wait until someone leaves the app, and after that for Wi-Fi. */
  const keep = (mayLoad = !isPhone || (document.hidden && isFree())) => {
    isBehind = false
    return keepFront(client, fetchOut, mayLoad).catch(report)
  }
  /** What the page in the background has stored while this one was there or not, see background.ts. */
  const hearBackground = () => {
    const topics = isPhone ? takeChanges() : []
    if (topics.length > 0) receive({ event: { type: 'changed', topics, userId: 'local' } })
  }
  const afterBackground = () => {
    // It may have stored its last feeds a moment ago, and these are not due any more.
    hearBackground()
    return tick()
  }
  const round = (isShort: boolean) => {
    if (!isPhone) return tick()
    // Nothing else works in the background of an iPhone, and a round that stood still there keeps nobody waiting.
    const turn = () => (isIphone ? tick(isShort) : inTurn(12_000, afterBackground))
    // The person may leave or come back in the middle of it.
    const isHidden = () => document.hidden
    return workAndTell(turn, client, platform().notify, isHidden, isShort ? 20_000 : undefined)
  }
  let isTold = false
  /** Nobody asked for this round. So it only says once what the person has to do something about. A full disk is on Home. */
  const tellOnce = (error: unknown) => {
    report(error)
    if (isTold || storageTrouble(error) !== 'closed') return
    isTold = true
    toast(messageOf(error), { tone: 'error' })
  }
  const work = (isShort = false) =>
    round(isShort).then(() => {
      // Most minutes bring nothing, and to read and write all of Home again would only cost power.
      if (isPhone && !document.hidden && !isBehind) return
      // In a short round, a slow photo comes later. The text is kept before the photos.
      return isShort ? Promise.race([keep(), wait(3000)]) : keep()
    }, tellOnce)
  // On a phone that shows something else, the phone says when to look for news. On Android that is in background.ts.
  const isAsleep = () => isPhone && document.hidden
  if (isIphone)
    onWork(async (isShort) => {
      await followTimeZone(client).catch(report)
      await work(isShort)
    })
  const onTick = () => void (isAsleep() || work())
  // While a podcast goes on out of sight, Android keeps the clock but not the page. Then all missed minutes come at once.
  let lastTick = 0
  let cleanedAt = Number.POSITIVE_INFINITY
  const clean = () => {
    cleanedAt = Date.now()
    void prune().catch(() => {})
    void invoke('db_clear').catch(report)
  }
  await listen('tick', () => {
    if (Math.abs(Date.now() - lastTick) < 30_000) return
    lastTick = Date.now()
    onTick()
    // A computer or a phone may keep the app open for weeks.
    if (lastTick - cleanedAt > 86_400_000) clean()
  })
  /** What changed on another device comes before the news, which an old round may bring in already. */
  const catchUp = () => void client.call('sync.now', { isAsked: false }).catch(() => {})
  let isBack = false
  // A new connection may need a moment, and nobody should wait a minute for the news after a tunnel.
  addEventListener('online', () =>
    setTimeout(() => {
      // Someone may switch it on in the settings of the phone.
      if (isAsleep()) isBack = true
      else catchUp()
      onTick()
    }, 1000),
  )
  // The same goes for a Wi-Fi after mobile data, for which the news may have waited.
  onWifi(() => setTimeout(onTick, 1000))
  await listen('refresh', () => void client.call('feeds.refresh', {}).catch(() => {}))
  // What happened before this page was there is in what it loads anyway.
  takeChanges()
  document.addEventListener('visibilitychange', () => {
    // Some people want nothing ahead of time over mobile data, also not at this moment.
    if (document.hidden) return void keep(navigator.onLine && !waitsForWifi())
    if (isPhone && (isBack || Date.now() - leftAt > 5 * 60_000)) catchUp()
    isBack = false
    hearBackground()
    // The clock may need another minute.
    if (isPhone) setTimeout(() => void (isAsleep() || work()), 1000)
  })
  let timer: ReturnType<typeof setTimeout>
  client.subscribe(({ type }) => {
    if (type !== 'changed') return
    isBehind = true
    clearTimeout(timer)
    timer = setTimeout(() => void (isBehind && keep()), 1500)
  })
  if (!isPhone) {
    await handOver(client)
    void saveDraft(client).catch(report)
  }
  setTimeout(() => void (isAsleep() || work()), 2_000)
  setTimeout(clean, 60_000)
  return client
}

/**
 * What someone has read or bookmarked goes to their other devices when they turn to another window, and not only with
 * the next round. Before the app ends, there is a moment for that too.
 */
async function handOver(client: Client): Promise<void> {
  let isAhead = false
  let last = 0
  client.subscribe((event) => {
    if (event.type === 'changed' && event.userId && !event.topics.includes('settings'))
      isAhead = true
  })
  const sync = async () => {
    if (!isAhead) return
    const { kind, signedOut, limitedUntil = 0 } = await client.call('sync.state', {})
    if (!kind || signedOut || Date.now() < limitedUntil) return
    isAhead = false
    last = Date.now()
    await client.call('sync.now', { isAsked: false })
  }
  addEventListener('blur', () => {
    if (Date.now() - last > 60_000) sync().catch(() => {})
  })
  await listen('leave', async () => {
    // What someone is writing is saved as soon as the window is hidden. On a Mac, full screen has to end before that.
    if (!document.hidden) dispatchEvent(new Event('leave'))
    await wait(300)
    await Promise.race([sync().catch(() => {}), wait(5000)])
    void invoke('window', { wish: 'end' })
  })
}

/** Resolves when the first screen is drawn. In a window that nobody sees, that never happens. */
const isDrawn = () =>
  new Promise<void>((done) => {
    requestAnimationFrame(() => setTimeout(done))
    setTimeout(done, 1000)
  })

/** Resolves as soon as somebody sees the app. */
const isSeen = () =>
  new Promise<void>((done) => {
    const look = () => document.hidden || done()
    look()
    document.addEventListener('visibilitychange', look)
  })

/** Takes a notification or a link that somebody has clicked on this computer, also before this page was there. */
async function goOn(): Promise<void> {
  const path = await invoke<string | null>('take_path')
  if (path?.startsWith('#')) location.hash = path
  else if (path) arrive(path)
}

/** Whether this computer cannot show any notifications. */
let isSilent = false

/** What every browser does for the page in it, and a bare window does not. */
function startWindow(): void {
  // Its menu has nothing for an app, except for fields, texts and pictures. Links have their own, see LinkMenu.tsx.
  addEventListener('contextmenu', (event) => {
    const useful = 'input, textarea, .reader img, .large img'
    const isUseful = event.target instanceof Element && event.target.closest(useful)
    if (!isUseful && !getSelection()?.toString()) event.preventDefault()
  })
  // An email can name another website than the one it leads to. A click opens this address, see onLink.
  addEventListener('mouseover', ({ target }) => {
    const link = target instanceof Element && target.closest('.prose a[target="_blank"]')
    if (!(link instanceof HTMLAnchorElement)) return
    link.title = link.dataset.goal ? '' : link.href
    // The words of a picture would hide it, and could themselves look like an address.
    if (target instanceof HTMLImageElement && target.title && !target.title.startsWith(link.title))
      target.title = `${link.title}\n${target.title}`
  })
  if (navigator.userAgent.includes('Linux'))
    addEventListener('keydown', (event) => {
      const { target, ctrlKey, shiftKey, altKey } = event
      const key = event.key.toLowerCase()
      const isRedo = key === 'y' || (key === 'z' && shiftKey)
      if (!ctrlKey || altKey || (key !== 'z' && !isRedo)) return
      if (!(target instanceof Element && target.matches('input, textarea'))) return
      event.preventDefault()
      document.execCommand(isRedo ? 'redo' : 'undo')
    })
  // WebKit frames what a menu gives the focus back to, also for someone who only uses the mouse.
  const root = document.documentElement
  // It also keeps the columns of a narrow window when that is made wide in one step, until all styles are read again.
  for (const width of [820, 1180])
    matchMedia(`(max-width: ${width}px)`).addEventListener('change', () => {
      const { theme } = root.dataset
      delete root.dataset.theme
      void root.offsetWidth
      root.dataset.theme = theme
    })
  // WebKitGTK draws sixty times a second, for as long as Home is open, when something that moves with the scrolling is
  // there while the app starts.
  root.toggleAttribute('data-starting', true)
  addEventListener('scroll', () => root.removeAttribute('data-starting'), {
    capture: true,
    once: true,
  })
  addEventListener('pointerdown', () => root.toggleAttribute('data-pointer', true), true)
  addEventListener('keydown', () => root.removeAttribute('data-pointer'), true)

  const tellLook = () => {
    const isDark = look.get().mode === 'system' ? null : mode.get() === 'dark'
    const ground = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    void invoke('set_look', { isDark, ground }).catch(() => {})
  }
  look.subscribe(tellLook)
  mode.subscribe(tellLook)
  tellLook()

  void invoke<boolean>('can_speak').then((canSpeak) => {
    if (canSpeak) setVoice(sayInParts(say, hush))
  })
}

/** Speech-dispatcher calls the usual speed 0. With 60 its voice eSpeak is twice as fast. */
async function say(text: string, lang = navigator.language, rate: number): Promise<boolean> {
  await silent
  const steps = Math.round((rate - 1) * (rate > 1 ? 60 : 190))
  return invoke('speak', { text, lang: lang.split('-')[0], rate: steps })
}
const hush = () => {
  silent = invoke('stop_speaking')
}
/** The next text waits for the end of the last one. Otherwise it could be stopped instead. */
let silent: Promise<unknown> = Promise.resolve()

/**
 * What a browser cannot do goes through the commands of the app. The window begins with what Home showed last, and the
 * engine starts right after that.
 */
export async function startDesktop(): Promise<Client> {
  if (isPhone) startPhone()
  else
    setPlatform({
      kind: 'desktop',
      pickFolder: async (title) =>
        (await invoke<string | null>('pick_folder', { title })) ?? undefined,
      openLink,
      notify: ({ title, body }, path) =>
        void invoke('notify', { title, body, path }).catch((error) => {
          // Once is enough to know why nothing arrives. Only a test, which has no path, always gets an answer.
          if (path && isSilent) return
          isSilent = true
          toast(messageOf(error), { tone: 'error' })
        }),
      mayNotify: async () => true,
      noticeState: () => 'yes',
      computer: {
        read: () => invoke('computer'),
        setBackground: (on) => invoke('set_background', { on }),
        setAutostart: (on) => invoke('set_autostart', { on }),
        window: (wish) => void invoke('window', { wish }),
      },
      files: { save: (name, content) => invoke('save_file', { name, content }) },
      rescue: damage.ask,
    })

  if (!isPhone) startWindow()

  // Links to websites open in the browser of the person, never inside this window.
  const onLink = (event: MouseEvent) => {
    // A link to a place in the article has led there already.
    if (event.button > 1 || event.defaultPrevented) return
    const link = (event.target as Element | null)?.closest?.('a[href]')
    if (!(link instanceof HTMLAnchorElement)) return
    // All places of the app are on this one page. An article could name another file of the app, such as plugin.html.
    if (link.href.split('#')[0] === location.href.split('#')[0]) return
    event.preventDefault()
    openLink(link.href)
  }
  addEventListener('click', onLink)
  addEventListener('auxclick', onLink)
  window.open = (address) => {
    openLink(String(address))
    return null
  }

  if (isIphone) await takePath().then(arrive, report)
  if (!isPhone) {
    await listen('open', goOn)
    await goOn()
  }

  // Its page comes before everything else, see Rescue.tsx.
  await damage.check(() => invoke('db_is_half'))
  // iOS also starts the app to look for news. With its screens, that would count as a visit and ask the AI for a briefing.
  const early = isIphone && document.hidden ? startEngine() : undefined
  if (early) await isSeen()

  // A notification leads somewhere else, and there the engine has to answer first.
  const { view, article } = readRoute()
  if (view !== 'home' || article || !openFront()) return early ?? startEngine()
  const starting = early ?? isDrawn().then(startEngine)
  // Without an engine, the last news would look as if everything worked. The next try shows what is wrong.
  starting.catch(() => {
    closeFront()
    location.reload()
  })
  return earlyClient(starting)
}
