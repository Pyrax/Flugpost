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
  toasts.set((list) => [...list.slice(-2), { id, text, tone, undo, action }])
  setTimeout(() => dismiss(id), undo || action || tone === 'error' ? 8000 : 3500)
}

export const dismiss = (id: number) => toasts.set((list) => list.filter((entry) => entry.id !== id))
