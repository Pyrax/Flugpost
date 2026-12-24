import { useEffect, useRef, useState } from 'react'
import { messageOf } from './data.ts'
import { play } from './feedback.ts'
import { toast } from './toast.ts'

/** What was typed into windows that were closed before it was saved. A key may be in it, so it is never written down. */
const drafts = new Map<string, { value: object; at: number }>()
/** Whoever opens the window much later begins anew. */
const keepFor = 30 * 60_000

/** Keeps what someone types for when the window opens again under this name. Without a name, nothing is kept. */
export function useKept<Value extends object>(name: string | undefined, initial: () => Value) {
  const [value, setValue] = useState(() => {
    const draft = name && drafts.get(name)
    return draft && Date.now() - draft.at < keepFor ? (draft.value as Value) : initial()
  })
  return {
    value,
    change: (patch: Partial<Value> | ((now: Value) => Partial<Value>)) =>
      setValue((now) => {
        const next = { ...now, ...(typeof patch === 'function' ? patch(now) : patch) }
        if (name) drafts.set(name, { value: next, at: Date.now() })
        return next
      }),
    /** Once it was saved. */
    forget: () => void (name && drafts.delete(name)),
  }
}

/**
 * For the button at the end of such a window: whether it is at work, and what went wrong, to be shown above it. When
 * someone has closed the window by then, a message tells them.
 */
export function useAttempt() {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const isOpen = useRef(false)
  useEffect(() => {
    isOpen.current = true
    return () => {
      isOpen.current = false
    }
  }, [])
  /** Returns whether it worked. */
  const attempt = async (work: () => Promise<void>): Promise<boolean> => {
    setBusy(true)
    setProblem('')
    try {
      await work()
      return true
    } catch (error) {
      play('error')
      if (isOpen.current) setProblem(messageOf(error))
      else toast(messageOf(error), { tone: 'error' })
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, problem, attempt, tryAgain: () => setProblem('') }
}
