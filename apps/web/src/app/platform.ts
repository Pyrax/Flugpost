/** What the surroundings can do: a browser tab, or the window of the desktop app. */
export interface Platform {
  kind: 'web' | 'desktop' | 'demo'
  /** Lets the person choose a folder on this computer. */
  pickFolder?(title: string): Promise<string | undefined>
  /** Shows a notification of the system. */
  notify(title: string, body: string, path?: string): void
  mayNotify(): Promise<boolean>
  /** Whether the system shows notifications: yes, not asked yet, refused by the person, or not possible here. */
  noticeState(): 'yes' | 'ask' | 'no' | 'never'
  /** What belongs to this computer and is never synced. */
  computer?: {
    read(): Promise<{ background: boolean; autostart: boolean }>
    setBackground(on: boolean): Promise<void>
    setAutostart(on: boolean): Promise<void>
  }
  /** Signs out of the server. */
  signOut?(): Promise<void>
}

/** Browsers allow notifications only for addresses with https:// and for this computer itself. */
const canNotify = () => 'Notification' in window && isSecureContext

export const web: Platform = {
  kind: 'web',
  notify(title, body, path) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return
    const note = new Notification(title, { body, icon: './icon-192.png', tag: path })
    note.onclick = () => {
      window.focus()
      if (path) location.hash = path
      note.close()
    }
  },
  noticeState() {
    if (!canNotify()) return 'never'
    return { granted: 'yes', default: 'ask', denied: 'no' }[Notification.permission] as 'yes'
  },
  async mayNotify() {
    if (!canNotify()) return false
    if (Notification.permission === 'default') await Notification.requestPermission()
    return Notification.permission === 'granted'
  },
}

let current: Platform = web
export const platform = () => current
export const setPlatform = (next: Platform) => {
  current = next
}
