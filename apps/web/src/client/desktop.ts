import type { Client } from '@flugpost/core'
import { type DistantEngine, engineOver, type Reply } from '@flugpost/core/apart'
import { type InvokeArgs, type InvokeOptions, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { openUrl } from '@tauri-apps/plugin-opener'
import { platform, setPlatform } from '../app/platform.ts'
import { shell } from '../app/shell.ts'
import type { Errand, ToWorker } from './desktop-engine.ts'
import { startPhone } from './phone.ts'

/** Android shows the same app in a window of its own, see MainActivity.kt. */
const isPhone = Boolean(shell)

const openLink = (address: string) => {
  if (!/^(https?|mailto|obsidian):/i.test(address)) return
  if (isPhone) platform().openLink?.(address)
  else void openUrl(address)
}

/** Starts the engine in a worker and runs its errands. */
async function startWorker(): Promise<DistantEngine> {
  const worker = new Worker(new URL('./desktop-engine.ts', import.meta.url), {
    type: 'module',
    name: isPhone ? 'phone' : 'desktop',
  })
  const send = (message: ToWorker) => worker.postMessage(message)
  const engine = engineOver(send)
  const run = async ({ errand, command, args, options }: Errand) => {
    try {
      const result = await invoke(command, args as InvokeArgs, options as InvokeOptions)
      send({ answer: errand, result })
    } catch (problem) {
      send({ answer: errand, problem })
    }
  }
  worker.addEventListener('message', ({ data }: MessageEvent<Errand | Reply>) => {
    if ('errand' in data) void run(data)
    else engine.receive(data)
  })
  const failure = new Promise<never>((_, reject) => {
    worker.addEventListener('error', ({ message }) => reject(new Error(message)))
  })
  await Promise.race([engine.ready(), failure])
  return engine
}

/** What a browser cannot do goes through the commands of the app. */
export async function startDesktop(): Promise<Client> {
  const starting = startWorker()

  if (isPhone) startPhone()
  else
    setPlatform({
      kind: 'desktop',
      pickFolder: async (title) =>
        (await invoke<string | null>('pick_folder', { title })) ?? undefined,
      openLink,
      notify: (title, body, path) => void invoke('notify', { title, body, path }),
      mayNotify: async () => true,
      noticeState: () => 'yes',
      computer: {
        read: () => invoke('computer'),
        setBackground: (on) => invoke('set_background', { on }),
        setAutostart: (on) => invoke('set_autostart', { on }),
      },
    })

  // Links to websites open in the browser of the person, never inside this window.
  addEventListener('click', (event) => {
    const link = (event.target as Element | null)?.closest?.('a[href]')
    if (!(link instanceof HTMLAnchorElement) || link.origin === location.origin) return
    event.preventDefault()
    openLink(link.href)
  })
  window.open = (address) => {
    openLink(String(address))
    return null
  }

  const engine = await starting
  const work = () => void engine.tick().catch((error) => console.error('Flugpost:', error))
  await listen('tick', work)
  await listen<string | null>('open', ({ payload }) => {
    if (payload) location.hash = payload
  })
  const { client } = engine
  await listen('refresh', () => void client.call('feeds.refresh', {}).catch(() => {}))
  setTimeout(work, 2_000)
  setTimeout(() => void engine.prune().catch(() => {}), 60_000)
  return client
}
