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
  isLeaving?: boolean
}

export const toasts = store<Toast[]>([])
let next = 1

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
  const stay = undo || action || tone === 'error' ? 8000 : 3500
  if (undo) last = { id, undo, at }
  toasts.set((list) => [
    ...list.filter((entry) => entry.undo || entry.text !== text).slice(-2),
    { id, text, tone, undo, action, of, at, stay },
  ])
  const leave = () => leaveIn(id, stay)
  // The desktop app also runs without a window. Then the message waits for it.
  if (document.hidden) document.addEventListener('visibilitychange', leave, { once: true })
  else leave()
}

const timers = new Map<number, ReturnType<typeof setTimeout>>()
/** Lets a message leave after a while. */
export function leaveIn(id: number, time: number): void {
  keepToast(id)
  timers.set(
    id,
    setTimeout(() => dismiss(id), time),
  )
}
/** Someone points at it and may want to use it. */
export function keepToast(id: number): void {
  clearTimeout(timers.get(id))
  timers.delete(id)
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
  if (!toasts.get().some((entry) => entry.id === id && !entry.isLeaving)) return
  toasts.set((list) =>
    list.map((entry) => (entry.id === id ? { ...entry, isLeaving: true } : entry)),
  )
  setTimeout(() => toasts.set((list) => list.filter((entry) => entry.id !== id)), 160)
}
