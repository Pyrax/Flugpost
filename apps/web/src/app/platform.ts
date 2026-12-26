import type { Notice } from '@flugpost/core'
import { storageTrouble } from '@flugpost/core/db'
import { type ComponentType, useSyncExternalStore } from 'react'

/**
 * What the surroundings can do: a page of a server (web), a page that needs none (browser), the window of the desktop
 * app, or the app on a phone.
 */
export interface Platform {
  kind: 'web' | 'browser' | 'desktop' | 'phone' | 'demo'
  /** Lets the person choose a folder on this device. */
  pickFolder?(title: string): Promise<string | undefined>
  /** What a folder is called, where its address is nothing to read. */
  nameFolder?(folder: string): string
  /** Where a page can neither save files nor choose them by itself. */
  files?: {
    save(name: string, text: string): Promise<void>
    pick?(several: boolean): Promise<{ name: string; text: string }[]>
    /** What another app has opened with this one. It is there only once. */
    take?(): Promise<string | undefined>
  }
  /** Copies a text at any time. A page may only do that in the moment of a tap. */
  copy?(text: string): Promise<void>
  /** Opens an address outside of this window. */
  openLink?(address: string): void
  /** Shows a notification of the system, which leads to a path. */
  notify(notice: Pick<Notice, 'title' | 'body'> & Partial<Notice>, path?: string): unknown
  /** The page tells this itself, so the server of this phone does not have to. Answers whether it already has. */
  keepTold?(notice: Notice): Promise<boolean>
  /** Asks for permission when nobody has yet. */
  mayNotify(): Promise<boolean>
  /** Whether the system shows notifications: yes, not asked yet, refused by the person, or not possible here. */
  noticeState(): 'yes' | 'ask' | 'no' | 'never'
  /** Looks again, because the person may have changed it in the settings of the system. */
  renewNoticeState?(): Promise<void>
  openNoticeSettings?(): void
  /** What belongs to this computer and is never synced. */
  computer?: {
    read(): Promise<{ background: boolean; autostart: boolean }>
    setBackground(on: boolean): Promise<void>
    setAutostart(on: boolean): Promise<void>
    /** What the keys of a window do. A browser does it by itself. */
    window(wish: 'close' | 'quit' | 'full' | 'larger' | 'smaller' | 'normal'): void
  }
  /** Leads to the page that brings back what a damaged database still has. A server does that by itself. */
  rescue?(): void
  /** Signs out of the server. */
  signOut?(): Promise<void>
  /** A page of the settings that only this kind has. The header leads to it. */
  page?: [id: string, title: string, Body: ComponentType]
  /** What only this kind has to say on another page of the settings, or in the window that connects something. */
  Note?: ComponentType<{ page: string }>
}

/** Browsers allow notifications only for addresses with https:// and for this computer itself. */
const canNotify = () => 'Notification' in window && isSecureContext

export const web: Platform = {
  kind: 'web',
  notify({ title, body }, path) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return
    const note = new Notification(title, { body, icon: './icon-192.png', tag: path })
    note.onclick = () => {
      window.focus()
      if (path) location.hash = path
      note.close()
    }
    // Whoever comes back sees what is new, and not every system takes it away by itself.
    addEventListener('focus', () => note.close(), { once: true })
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

/** What helps when something did not load because the database is damaged. To load it again does not. */
export const rescueFrom = (error: unknown) =>
  storageTrouble(error) === 'damaged' ? current.rescue : undefined

function screen(media: string) {
  const query = () => matchMedia(media)
  const is = () => query().matches
  const onChange = (change: () => void) => {
    const now = query()
    now.addEventListener('change', change)
    return () => now.removeEventListener('change', change)
  }
  return { is, use: () => useSyncExternalStore(onChange, is) }
}
/** For a page that scrolls by itself. Whoever wants less motion is there at once. */
export const smooth = (): ScrollBehavior =>
  matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'

const narrow = screen('(max-width: 820px)')
const single = screen('(max-width: 820px), (max-height: 500px) and (pointer: coarse)')
/** A phone, or a window as narrow as one. The styles change at the same width. */
export const isNarrow = narrow.is
/** The same for a component that stays while someone turns or unfolds the phone. */
export const useNarrow = narrow.use
/** Whether a list and a text are never beside each other. That is also so on a phone that lies on its side. */
export const isSingle = single.is
export const useSingle = single.use

const upright = screen('(max-width: 820px) and (orientation: portrait)')
/** For a scene that has another picture for a phone, as long as nobody turns the phone on its side. */
export const useUpright = upright.use

const columns = screen('(min-width: 1180.02px)')
/** Whether the feeds have room beside a list and a text. */
export const hasColumns = columns.is
export const useColumns = columns.use

/** Whether people point with a finger here, and not with a mouse. */
export const isTouch = () => matchMedia('(pointer: coarse)').matches

/** Opens an address that belongs to another program, such as a note in Obsidian. */
export function openProgram(address: string): void {
  if (current.openLink) current.openLink(address)
  else location.href = address
}
