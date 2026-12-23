import { useEffect, useRef } from 'react'

/** Keys that work anywhere, except while typing. Two keys in a row are written as "g h". */
export function useKeys(bindings: Record<string, (event: KeyboardEvent) => void>): void {
  const latest = useRef(bindings)
  latest.current = bindings
  useEffect(() => {
    let before = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target as HTMLElement
      if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (document.querySelector('dialog[open], [popover]:popover-open:not(.toasts)')) return
      const key = event.key === ' ' ? 'Space' : event.key
      const both = before && latest.current[`${before} ${key}`]
      const run = both || latest.current[key]
      before = both ? '' : key
      clearTimeout(timer)
      timer = setTimeout(() => {
        before = ''
      }, 900)
      if (run) run(event)
    }
    addEventListener('keydown', onKey)
    return () => {
      removeEventListener('keydown', onKey)
      clearTimeout(timer)
    }
  }, [])
}
