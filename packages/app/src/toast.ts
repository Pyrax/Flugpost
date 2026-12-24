import { store } from './store.ts'

export interface Toast {
  id: number
  text: string
  tone: 'plain' | 'error'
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

export const dismiss = (id: number) => toasts.set((list) => list.filter((entry) => entry.id !== id))
