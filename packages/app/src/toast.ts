import { store } from './store.ts'

interface Toast {
  id: number
  text: string
  /** `busy` says what is going on right now. */
  tone: 'plain' | 'error' | 'busy'
  undo?: () => void
  action?: { label: string; run: () => void }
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
  const undo = toasts.get().find((entry) => entry.id === id)?.undo ?? kept?.undo
  if (!undo || id === undefined) return false
  if (last?.id === id) last = undefined
  dismiss(id)
  undo()
  return true
}

export function toast(
  text: string,
  { tone = 'plain', undo, action }: Partial<Omit<Toast, 'id' | 'text'>> = {},
): void {
  const id = next++
  if (undo) last = { id, undo, at: Date.now() }
  toasts.set((list) => [
    ...list.filter((entry) => entry.undo || entry.text !== text).slice(-2),
    { id, text, tone, undo, action },
  ])
  const leave = () =>
    setTimeout(() => dismiss(id), undo || action || tone === 'error' ? 8000 : 3500)
  // The desktop app also runs without a window. Then the message waits for it.
  if (document.hidden) document.addEventListener('visibilitychange', leave, { once: true })
  else leave()
}

/** Says what is going on, as soon as it takes longer than a moment. */
export async function during<Result>(text: string, work: Promise<Result>): Promise<Result> {
  const id = next++
  const timer = setTimeout(() => toasts.set((list) => [...list, { id, text, tone: 'busy' }]), 400)
  try {
    return await work
  } finally {
    clearTimeout(timer)
    dismiss(id)
  }
}

export const dismiss = (id: number) => toasts.set((list) => list.filter((entry) => entry.id !== id))
