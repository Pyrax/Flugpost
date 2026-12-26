import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Client } from '@flugpost/core'
import { engineOver } from '@flugpost/core/apart'
import { setPlatform, web } from '../../app/platform.ts'
import { navigate } from '../../app/router.ts'
import { shell } from '../../app/shell.ts'
import { AboutBrowser, BrowserNote } from './About.tsx'
import { asleep, isBlocked } from './choice.ts'
import { keepFiles } from './files.ts'
import { wipe } from './wipe.ts'
import type { FromPage, ToPage } from './worker.ts'

/** Several tabs ask the same engine, and each of them counts its questions from another number. */
const firstQuestion = () => Math.floor(Math.random() * 2 ** 20) * 2 ** 32

const renewedKey = 'flugpost-renewed'

/** Another tab runs a newer version. Once is enough, because the browser may still have only this one. */
function renew(): void {
  const last = Number(sessionStorage.getItem(renewedKey))
  if (Date.now() - last < 10 * 60_000) return
  sessionStorage.setItem(renewedKey, String(Date.now()))
  location.reload()
}

/** The system shows it, also on a phone, where a page may not do that by itself. */
async function notify({ title, body }: { title: string; body: string }, path?: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  const worker = await navigator.serviceWorker?.getRegistration()
  if (!worker) return web.notify({ title, body }, path)
  await worker.showNotification(title, { body, icon: './icon-192.png', tag: path, data: path })
}

/** A private window and old browsers have no place for files. */
async function checkStorage(): Promise<void> {
  try {
    await navigator.storage.getDirectory()
  } catch {
    throw new Error(
      t(
        'This browser keeps nothing for this page. That is so in a private window, and in a browser that is some years old.',
      ),
    )
  }
}

/** Flugpost without a server: the engine runs in this browser, and keeps everything here. */
export async function startBrowser(): Promise<Client> {
  await checkStorage()
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  setPlatform({
    ...web,
    kind: 'browser',
    notify,
    rescue: () => navigate({ view: 'settings', id: 'browser' }),
    page: ['browser', 'This browser', () => AboutBrowser({ onWipe: () => wipe(worker) })],
    Note: BrowserNote,
  })
  const send = (message: FromPage) => worker.postMessage(message)
  const engine = engineOver(send, firstQuestion())
  const broken = Promise.withResolvers<never>()
  let isStarted = false
  worker.addEventListener('message', ({ data }: MessageEvent<ToPage>) => {
    if ('renew' in data) renew()
    else if ('blocked' in data) {
      if (isStarted) toast(t(asleep), { tone: 'error' })
      else isBlocked.set(true)
    } else if (!('broken' in data)) engine.receive(data)
    else if (isStarted) toast(data.broken, { tone: 'error' })
    else broken.reject(new Error(data.broken))
  })
  worker.addEventListener('error', ({ message }) => broken.reject(new Error(message)))

  // Phones put a page to sleep soon after nobody sees it, and then it could not make room for another tab.
  const isPhone = matchMedia('(pointer: coarse)').matches
  const look = () => send({ isSeen: !document.hidden, isPhone })
  document.addEventListener('visibilitychange', look)
  // On a computer, a tab in the back works as well, and may be opened there.
  if (isPhone) look()
  else send({ isSeen: true, isPhone })

  try {
    await Promise.race([engine.ready(), broken.promise])
  } catch (error) {
    // It may still have the files.
    worker.terminate()
    throw error
  }
  isStarted = true
  shell?.ready()
  void keepFiles()
  return engine.client
}
