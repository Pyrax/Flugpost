import { type Client, createEngine, type Db, type Host, httpOver, UserError } from '@flugpost/core'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { fetch as send } from '@tauri-apps/plugin-http'
import { openUrl } from '@tauri-apps/plugin-opener'
import { setPlatform } from '../app/platform.ts'
import { shell } from '../app/shell.ts'

/** The database lives outside of the window, see apps/desktop/src-tauri/src/db.rs. */
const db: Db = {
  all: (sql, params = []) => invoke('db_all', { sql, params }),
  run: (sql, params = []) => invoke('db_batch', { statements: [{ sql, params }] }),
  batch: (statements) => invoke('db_batch', { statements }),
}

/** The app on Android has only the window, the database and the network, see lib.rs. */
const isPhone = Boolean(shell)

const computer: Pick<Host, 'files' | 'runProgram'> = {
  files: {
    read: async (folder, path) =>
      (await invoke<string | null>('file_read', { folder, path })) ?? undefined,
    write: (folder, path, content) => invoke('file_write', { folder, path, content }),
    list: (folder) => invoke('file_list', { folder }),
  },
  runProgram: (program, args, input) =>
    invoke<string>('run_program', { program, args, input }).catch((problem) => {
      // Tauri hands over the text alone, and only a UserError is shown to people.
      throw new UserError(String(problem))
    }),
}

const host: Host = {
  kind: isPhone ? 'phone' : 'desktop',
  fetch: (url, init) => send(url, init),
  clouds: __CLOUDS__,
  ...(isPhone ? {} : computer),
}

const openLink = (address: string) => {
  if (/^(https?|mailto):/i.test(address)) void openUrl(address)
}

/** The engine runs inside the window. What a browser cannot do goes through the commands of the app. */
export async function startDesktop(): Promise<Client> {
  const engine = await createEngine({
    db,
    host,
    http: httpOver((url, init) => {
      const headers = new Headers(init.headers)
      // Without this, the plugin names the window as the origin, and Microsoft refuses to sign in a website this way.
      headers.set('Origin', '')
      return send(url, { ...init, headers, maxRedirections: 0 })
    }),
  })

  if (isPhone)
    setPlatform({
      kind: 'desktop',
      notify: () => {},
      mayNotify: async () => false,
      noticeState: () => 'never',
    })
  else
    setPlatform({
      kind: 'desktop',
      pickFolder: async (title) =>
        (await invoke<string | null>('pick_folder', { title })) ?? undefined,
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

  const work = () => void engine.tick().catch((error) => console.error('Flugpost:', error))
  await listen('tick', work)
  await listen<string | null>('open', ({ payload }) => {
    if (payload) location.hash = payload
  })
  const client = engine.client()
  await listen('refresh', () => void client.call('feeds.refresh', {}).catch(() => {}))
  setTimeout(work, 2_000)
  setTimeout(() => void engine.prune().catch(() => {}), 60_000)
  return client
}
