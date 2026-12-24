import { store } from './store.ts'

export interface Toast {
  id: number
  text: string
  /** `busy` says what is going on right now. */
  tone: 'plain' | 'error' | 'busy'
  undo?: () => void
  action?: { label: string; run: () => void }
}

export const toasts = store<Toast[]>([])
let next = 1

export function toast(
  text: string,
  { tone = 'plain', undo, action }: Partial<Omit<Toast, 'id' | 'text'>> = {},
): void {
  const id = next++
  toasts.set((list) => [
    ...list.filter((entry) => entry.undo || entry.text !== text).slice(-2),
    { id, text, tone, undo, action },
  ])
  const leave = () =>
    setTimeout(() => dismiss(id), undo || action || tone === 'error' ? 8000 : 3500)
  // The desktop app also runs without a window. Then the message waits for it.
  if (typeof document === 'undefined' || !document.hidden) leave()
  else document.addEventListener('visibilitychange', leave, { once: true })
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
