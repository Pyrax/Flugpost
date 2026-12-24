import { earlyClient } from '@flugpost/app/front'
import type { Client } from '@flugpost/core'
import { type InvokeArgs, type InvokeOptions, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { fetch as send } from '@tauri-apps/plugin-http'
import { openUrl } from '@tauri-apps/plugin-opener'
import { platform, setPlatform } from '../app/platform.ts'
import { readRoute } from '../app/router.ts'
import { shell } from '../app/shell.ts'
import { startWorker } from './engine.ts'
import { closeFront, keepFront, openFront } from './front.ts'
import { onWork, report, startPhone } from './phone.ts'
import { workAndTell } from './tell.ts'

/** iPads call themselves Macs, but no Mac has a screen to touch. */
const isIphone = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1
/** Android shows the same app in a window of its own, see MainActivity.kt. */
const isPhone = Boolean(shell) || isIphone

const openLink = (address: string) => {
  if (!/^(https?|mailto|obsidian):/i.test(address)) return
  if (isPhone) platform().openLink?.(address)
  else void openUrl(address)
}

/** The engine with its clock. The next start of the app begins with what is on Home a moment after each change. */
async function startEngine(): Promise<Client> {
  const { client, tick, prune } = await startWorker(
    isPhone ? 'phone' : 'desktop',
    (command, args, options) => invoke(command, args as InvokeArgs, options as InvokeOptions),
  )
  const keep = () => keepFront(client, (address) => send(address)).catch(report)
  const round = () =>
    // The person may leave or come back in the middle of it.
    isPhone ? workAndTell(tick, client, platform().notify, () => document.hidden) : tick()
  const work = () => round().then(keep, report)
  if (isPhone) onWork(work)
  // On a phone that shows something else, Android says when to look for news.
  await listen('tick', () => void (isPhone && document.hidden ? undefined : work()))
  await listen('refresh', () => void client.call('feeds.refresh', {}).catch(() => {}))
  document.addEventListener('visibilitychange', () => document.hidden && void keep())
  let timer: ReturnType<typeof setTimeout>
  client.subscribe(({ type }) => {
    if (type !== 'changed') return
    clearTimeout(timer)
    timer = setTimeout(keep, 1500)
  })
  setTimeout(work, 2_000)
  setTimeout(() => void prune().catch(() => {}), 60_000)
  return client
}

/** Resolves when the first screen is drawn. In a window that nobody sees, that never happens. */
const isDrawn = () =>
  new Promise<void>((done) => {
    requestAnimationFrame(() => setTimeout(done))
    setTimeout(done, 1000)
  })

/**
 * What a browser cannot do goes through the commands of the app. The window begins with what Home showed last, and the
 * engine starts right after that.
 */
export async function startDesktop(): Promise<Client> {
  if (isPhone) startPhone(isIphone)
  else
    setPlatform({
      kind: 'desktop',
      pickFolder: async (title) =>
        (await invoke<string | null>('pick_folder', { title })) ?? undefined,
      openLink,
      notify: ({ title, body }, path) => void invoke('notify', { title, body, path }),
      mayNotify: async () => true,
      noticeState: () => 'yes',
      computer: {
        read: () => invoke('computer'),
        setBackground: (on) => invoke('set_background', { on }),
        setAutostart: (on) => invoke('set_autostart', { on }),
        window: (wish) => void invoke('window', { wish }),
      },
      files: { save: (name, content) => invoke('save_file', { name, content }) },
    })

  // The buttons on the side of a mouse, which every browser knows.
  if (!isPhone)
    addEventListener('mouseup', ({ button }) => {
      if (button === 3) history.back()
      if (button === 4) history.forward()
    })

  // The menu of a browser has nothing for an app, except for a text and the address of a website.
  if (!isPhone)
    addEventListener('contextmenu', (event) => {
      const isUseful =
        event.target instanceof Element && event.target.closest('input, textarea, a[href^="http"]')
      if (!isUseful && !getSelection()?.toString()) event.preventDefault()
    })

  // Links to websites open in the browser of the person, never inside this window.
  addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest?.('a[href]')
    if (!(link instanceof HTMLAnchorElement)) return
    // All places of the app are on this one page. An article could name another file of the app, such as plugin.html.
    if (link.href.split('#')[0] === location.href.split('#')[0]) return
    event.preventDefault()
    openLink(link.href)
  })
  window.open = (address) => {
    openLink(String(address))
    return null
  }

  await listen<string | null>('open', ({ payload }) => {
    if (payload) location.hash = payload
  })

  // A notification leads somewhere else, and there the engine has to answer first.
  const { view, article } = readRoute()
  if (view !== 'home' || article || !openFront()) return startEngine()
  const starting = isDrawn().then(startEngine)
  // Without an engine, the last news would look as if everything worked. The next try shows what is wrong.
  starting.catch(() => {
    closeFront()
    location.reload()
  })
  return earlyClient(starting)
}
