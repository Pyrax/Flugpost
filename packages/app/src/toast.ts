import { t } from './language.ts'
import { store } from './store.ts'

interface Toast {
  id: number
  text: string
  /** `busy` says what is going on right now. */
  tone: 'plain' | 'error' | 'busy'
  undo?: () => void
  action?: { label: string; run: () => void }
  /** The command that failed, or the feed that was left. */
  of?: string
  /** When it came, and for how many milliseconds it stays. One that is `busy` stays until the work is done. */
  at: number
  stay: number
  /** Since when its time stands still, and why. */
  held?: { since: number; by: Hold[] }
  isLeaving?: boolean
}
/** A finger or the mouse is on it, or its button has the focus. */
type Hold = 'pointer' | 'focus'

export const toasts = store<Toast[]>([])
let next = 1
const find = (id: number) => toasts.get().find((entry) => entry.id === id)
const change = (id: number, news: Partial<Toast>) =>
  toasts.set((list) => list.map((entry) => (entry.id === id ? { ...entry, ...news } : entry)))

/** Some people need longer to read a message, or to reach its button. For them, no message leaves before that. */
let least = { text: 0, button: 0 }
export const giveTime = (text: number, button: number): void => {
  least = { text, button }
}

/** The last change that can be taken back, also after its message has left. */
let last: { id: number; undo: () => void; at: number } | undefined
/** After this time, nobody remembers what the last change was. */
const undoTime = 5 * 60_000

/** Takes a change back, but only once. Without an id it is the last one. */
export function undoLast(id = last?.id): boolean {
  const kept = last && last.id === id && Date.now() - last.at < undoTime ? last : undefined
  const shown = toasts.get().find((entry) => entry.id === id && !entry.isLeaving)
  const undo = shown?.undo ?? kept?.undo
  if (!undo || id === undefined) return false
  if (last?.id === id) last = undefined
  dismiss(id)
  undo()
  return true
}

/** Keeps a change that everybody can see, so that it can be taken back without a message about it. */
export const rememberUndo = (undo: () => void): void => {
  last = { id: next++, undo, at: Date.now() }
}

export function toast(
  text: string,
  {
    tone = 'plain',
    undo,
    action,
    of,
  }: Partial<Pick<Toast, 'tone' | 'undo' | 'action' | 'of'>> = {},
): void {
  const id = next++
  const at = Date.now()
  const hasButton = Boolean(undo || action)
  const stay = Math.max(
    hasButton || tone === 'error' ? 8000 : 3500,
    hasButton ? least.button : least.text,
  )
  if (undo) last = { id, undo, at }
  toasts.set((list) => [
    ...list.filter((entry) => entry.undo || entry.text !== text).slice(-2),
    { id, text, tone, undo, action, of, at, stay },
  ])
  const leave = () => {
    change(id, { at: Date.now() })
    leaveIn(id, stay)
  }
  // The desktop app also runs without a window. Then the message waits for it.
  if (document.hidden) document.addEventListener('visibilitychange', leave, { once: true })
  else leave()
}

const timers = new Map<number, ReturnType<typeof setTimeout>>()
/** Lets a message leave after a while. */
function leaveIn(id: number, time: number): void {
  timers.set(
    id,
    setTimeout(() => dismiss(id), time),
  )
}

/** Someone may want to use it, so its time stands still. */
export function holdToast(id: number, by: Hold): void {
  const entry = find(id)
  if (!entry) return
  clearTimeout(timers.get(id))
  const { since = Date.now(), by: others = [] } = entry.held ?? {}
  change(id, { held: { since, by: [...others, by] } })
}
/** Its time goes on, with at least a moment to come back to it. */
export function freeToast(id: number, by: Hold): void {
  const entry = find(id)
  if (!entry?.held) return
  const { since } = entry.held
  const others = entry.held.by.filter((one) => one !== by)
  if (others.length > 0) {
    change(id, { held: { since, by: others } })
    return
  }
  change(id, { held: undefined, at: entry.at + Date.now() - since })
  if (entry.tone !== 'busy') leaveIn(id, Math.max(2500, entry.at + entry.stay - since))
}

/** Says what is going on, as soon as it takes longer than a moment. What has a `stop` can be cancelled there. */
export async function during<Result>(
  text: string,
  work: Promise<Result>,
  stop?: AbortController,
): Promise<Result> {
  const id = next++
  const action = stop && { label: t('Cancel'), run: () => stop.abort() }
  const timer = setTimeout(() => {
    toasts.set((list) => [...list, { id, text, tone: 'busy', action, at: Date.now(), stay: 0 }])
  }, 400)
  const end = () => {
    clearTimeout(timer)
    dismiss(id)
  }
  if (stop?.signal.aborted) end()
  stop?.signal.addEventListener('abort', end)
  try {
    return await work
  } finally {
    end()
  }
}

/** The command has worked now, or the feed is back, so nobody needs to read any longer what was before. */
export function settle(what: string): void {
  for (const { id, of } of toasts.get()) if (of === what) dismiss(id)
}

/** It fades away for a moment, in which it can no longer be used. */
export function dismiss(id: number): void {
  const entry = find(id)
  if (!entry || entry.isLeaving) return
  change(id, { isLeaving: true })
  setTimeout(() => toasts.set((list) => list.filter((entry) => entry.id !== id)), 160)
}
