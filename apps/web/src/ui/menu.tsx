import { Check } from 'lucide-react'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLayer } from '../app/router.ts'
import { cx } from './index.tsx'
import { usePull } from './pull.ts'

export interface MenuItem {
  label: string
  hint?: string
  icon?: ReactNode
  checked?: boolean
  danger?: boolean
  disabled?: boolean
  run: () => void
}
export type MenuEntry = MenuItem | 'line' | { heading: string } | false | undefined

/** What a menu belongs to: a button, or the point where something was held. */
type Place = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

const buttons = 'button:not(:disabled)'
const isNarrow = () => matchMedia('(max-width: 820px)').matches

function put(menu: HTMLElement, from: Place, align: 'start' | 'end'): void {
  const { offsetWidth: width, offsetHeight: height } = menu
  const left = align === 'end' ? from.right - width : from.left
  const isAbove = from.bottom + height + 8 > innerHeight && from.top > height
  const top = isAbove ? from.top - height - 6 : from.bottom + 6
  // The bars of a phone lie on top of the page, and a finger would hit those instead.
  menu.style.left = `max(8px + var(--inset-left, 0px), min(${left}px, 100vw - var(--inset-right, 0px) - ${width + 8}px))`
  menu.style.top = `max(8px + var(--inset-top, 0px), min(${top}px, 100dvh - var(--inset-bottom, 0px) - ${height + 8}px))`
}

/**
 * A list of actions. It opens beside what it belongs to, and on narrow screens from the bottom edge, where the thumb
 * is. Arrow keys move. Escape, the back button, a tap beside it and pulling it down close it.
 */
export function ActionList({
  label,
  title,
  items,
  open,
  place,
  align = 'end',
  onClose,
}: {
  label: string
  title?: string
  items: () => MenuEntry[]
  open: boolean
  place: () => Place | undefined
  align?: 'start' | 'end'
  onClose: () => void
}) {
  const menu = useRef<HTMLDialogElement>(null)
  // While the menu leaves, it still shows what it had.
  const entries = useRef<MenuEntry[]>([])
  if (open) entries.current = items()
  const latest = useRef(place)
  latest.current = place

  useLayoutEffect(() => {
    const element = menu.current
    if (!element || element.open === open) return
    if (!open) return element.close()
    element.removeAttribute('style')
    element.showModal()
    const from = latest.current()
    if (!from || isNarrow()) return
    put(element, from, align)
    element.querySelector<HTMLElement>(buttons)?.focus()
  }, [open, align])
  useEffect(() => {
    const element = menu.current
    return () => element?.close()
  }, [])
  useLayer(open, onClose)
  usePull({
    sign: menu,
    box: () => menu.current,
    edge: 'top',
    run: open && isNarrow() ? onClose : undefined,
    weight: 1,
  })

  const move = (event: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const all = [...(menu.current?.querySelectorAll<HTMLElement>(buttons) ?? [])]
    const at = all.indexOf(document.activeElement as HTMLElement)
    all[(at + step + all.length) % all.length]?.focus()
  }

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes a dialog by itself
    <dialog
      ref={menu}
      aria-label={label}
      className="menu"
      onClose={onClose}
      onClick={(event) => {
        // A click that nothing inside has taken happened beside the menu.
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div role="menu" aria-label={label} tabIndex={-1} className="menu-body" onKeyDown={move}>
        {title && (
          <p className="menu-title" dir="auto">
            {title}
          </p>
        )}
        {entries.current.map((item, index) => {
          if (!item) return null
          if (item === 'line')
            // biome-ignore lint/suspicious/noArrayIndexKey: a line has nothing else
            return <hr key={index} className="my-1.5 border-line" />
          if ('heading' in item)
            return (
              <div key={item.heading} className="px-3 pt-2 pb-1 text-muted text-xs">
                {item.heading}
              </div>
            )
          return (
            <button
              key={item.label}
              type="button"
              {...(item.checked === undefined
                ? { role: 'menuitem' }
                : { role: 'menuitemcheckbox', 'aria-checked': item.checked })}
              disabled={item.disabled}
              className={cx('menu-item', item.danger && 'text-alert')}
              onClick={() => {
                // The focus goes back to where it was before the action moves it.
                menu.current?.close()
                item.run()
              }}
            >
              {item.icon !== undefined && <span className="menu-icon">{item.icon}</span>}
              <span className="min-w-0 flex-1">
                {item.label}
                {item.hint && <span className="block text-muted text-xs">{item.hint}</span>}
              </span>
              {item.checked && <Check aria-hidden className="size-4" />}
            </button>
          )
        })}
      </div>
    </dialog>
  )
}

/** A button with a list of actions. */
export function Menu({
  label,
  trigger,
  className,
  items,
  align,
}: {
  label: string
  trigger: ReactNode
  className?: string
  items: MenuEntry[] | (() => MenuEntry[])
  align?: 'start' | 'end'
}) {
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        className={className ?? 'icon-button'}
        onClick={() => setOpen(true)}
      >
        {trigger}
      </button>
      <ActionList
        label={label}
        items={() => (typeof items === 'function' ? items() : items)}
        open={open}
        place={() => button.current?.getBoundingClientRect()}
        align={align}
        onClose={() => setOpen(false)}
      />
    </>
  )
}
