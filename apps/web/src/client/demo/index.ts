import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Client, Input } from '@flugpost/core'
import { migrations } from '@flugpost/core/schema'
import { themeOf } from '@flugpost/themes'
import { setPlatform, web } from '../../app/platform.ts'
import { navigate } from '../../app/router.ts'
import { look } from '../../app/theme.ts'
import { AboutDemo, DemoNote } from './About.tsx'
import { type Kept, keeper, readKept } from './keep.ts'
import { type Memory, openMemory } from './memory.ts'
import { cloudId, type Demo, content as newest, openDemo } from './seed.ts'

type Settings = Input<'settings.update'>

/** Where a browser refuses it, even a look at the storage is an error. The demo then has one until it is closed. */
function allowStorage(name: 'localStorage' | 'sessionStorage'): void {
  try {
    window[name].getItem('')
  } catch {
    const values = new Map<string, string>()
    const value = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, text: string) => values.set(key, text),
      removeItem: (key: string) => values.delete(key),
    }
    Object.defineProperty(window, name, { value })
  }
}

/** Nobody has the websites of the invented outlets, and no cloud storage knows the demo. */
function stayHere(): void {
  const isInvented = (address: string | URL) => {
    const { hostname, searchParams } = new URL(address, location.href)
    return hostname.endsWith('.example') || searchParams.get('client_id') === cloudId
  }
  const say = () => toast(t('This leads nowhere, because it is invented for the demo.'))
  addEventListener(
    'click',
    (event) => {
      const link = event.target instanceof Element ? event.target.closest('a') : undefined
      if (!link?.href || !isInvented(link.href)) return
      event.preventDefault()
      say()
    },
    { capture: true },
  )
  const open = window.open.bind(window)
  window.open = (address = '', ...rest) => {
    if (!isInvented(address)) return open(address, ...rest)
    say()
    return null
  }
}

const greet = (text: string) =>
  toast(t(text), {
    action: { label: t('More'), run: () => navigate({ view: 'settings', id: 'demo' }) },
  })

/** Whether this version of the demo can go on with what was kept. */
const isFitting = ({ content, schema }: Kept) => content === newest && schema <= migrations.length

/** Goes on where the last visit ended. */
async function goOn({ db, replace }: Memory, kept: Kept): Promise<Demo | undefined> {
  if (!isFitting(kept)) return
  try {
    replace(kept.piece)
    return await openDemo(db, kept)
  } catch (error) {
    console.warn('Flugpost: the demo begins anew, because the kept one cannot be read.', error)
  }
}

/** What someone chose in an older demo is also right for the new one. */
async function settingsOf({ db, replace }: Memory, kept: Kept): Promise<Settings> {
  try {
    replace(kept.piece)
    const { client } = await openDemo(db)
    return await client.call('settings.get', {})
  } catch {
    return {}
  }
}

async function beginAnew(memory: Memory, old: Kept | undefined): Promise<Demo> {
  const { theme, mode } = look.get()
  const settings = old ? await settingsOf(memory, old) : {}
  memory.replace()
  const demo = await openDemo(memory.db)
  await demo.fill()
  await demo.client.call('settings.update', { theme, mode, ...settings })
  const news = old
    ? 'The demo was renewed, so your bookmarks and other changes are gone.'
    : 'This is a demo of the feed reader Flugpost, with invented news.'
  setTimeout(() => greet(news), 1500)
  return demo
}

/** The whole app in one browser window: the real engine with a database in memory and invented outlets. */
export async function startDemo(): Promise<Client> {
  allowStorage('localStorage')
  allowStorage('sessionStorage')
  setPlatform({ ...web, kind: 'demo', page: ['demo', 'Demo', AboutDemo], Note: DemoNote })
  stayHere()

  const address = new URLSearchParams(location.search)
  const theme = address.get('theme')
  if (theme) look.set((now) => ({ ...now, theme: themeOf(theme).id }))
  let onUse = () => {}
  const memory = await openMemory(() => onUse())
  // To see the first start. The kept demo stays as it is.
  if (address.has('empty')) {
    localStorage.removeItem('flugpost:started')
    const { client, run } = await openDemo(memory.db)
    run()
    return client
  }

  const kept = await readKept()
  const old = kept && (await goOn(memory, kept))
  const demo = old ?? (await beginAnew(memory, kept))
  const { client, times } = demo
  // A new demo is saved at once, and one that was kept when something changes.
  let known = old ? memory.changes() : -1
  if (theme) {
    await client.call('settings.update', { theme: look.get().theme })
    // Another choice later on is not undone by loading the page again.
    history.replaceState(history.state, '', location.pathname + location.hash)
  }

  onUse = keeper(kept?.saved, {
    isNew: () => memory.changes() !== known,
    take() {
      known = memory.changes()
      return {
        content: newest,
        schema: migrations.length,
        started: times.started,
        saved: Date.now(),
        piece: memory.read(),
      }
    },
    renew(kept) {
      if (!isFitting(kept) || kept.schema !== migrations.length) return false
      memory.replace(kept.piece)
      known = memory.changes()
      times.started = kept.started
      demo.renew()
      return true
    },
  })
  demo.run()
  return client
}
