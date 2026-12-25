import { t } from '@flugpost/app/language'
import { Check, Minus, Plus } from 'lucide-react'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isNarrow, isTouch, platform } from '../app/platform.ts'
import { useLayer } from '../app/router.ts'
import { cx } from './index.tsx'
import { usePull } from './pull.ts'

interface MenuItem {
  /** For a list in which two can have the same label. */
  id?: string
  label: string
  hint?: string
  icon?: ReactNode
  checked?: boolean
  danger?: boolean
  disabled?: boolean
  /** The menu stays open, for whoever changes more than one thing. */
  stays?: boolean
  run: () => void
}
/** Something with a few sizes. The page behind the menu shows each of them at once. */
interface MenuSteps {
  steps: string
  icon?: ReactNode
  value: string
  less?: () => void
  more?: () => void
}
export type MenuEntry = MenuItem | MenuSteps | 'line' | { heading: string } | false | undefined

/** What a menu belongs to: a button, or the point where something was held. */
type Place = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

const buttons = 'button:not(:disabled)'

/** Whether a menu that opens now comes from the bottom edge. A laptop may have a touch screen and be used with its mouse. */
const hasThumb = () => isTouch() || document.documentElement.hasAttribute('data-touch')
/** The same for one that is open, see touch.css. */
const isAtThumb = (menu: HTMLElement) => isNarrow() && menu.matches('[data-thumb]')

function put(menu: HTMLElement, from: Place, align: 'start' | 'end'): void {
  const { offsetWidth: width, offsetHeight: height } = menu
  const left = align === 'end' ? from.right - width : from.left
  const isAbove = from.bottom + height + 8 > innerHeight && from.top > height
  const top = isAbove ? from.top - height - 6 : from.bottom + 6
  // The bars of a phone lie on top of the page, and a finger would hit those instead.
  menu.style.left = `max(8px + var(--inset-left, 0px), min(${left}px, 100vw - var(--inset-right, 0px) - ${width + 8}px))`
  menu.style.top = `max(8px + var(--inset-top, 0px), min(${top}px, 100dvh - var(--inset-bottom, 0px) - ${height + 8}px))`
}

/** Where a key leads in a menu: an arrow, the first and the last one, or the next that begins with this letter. */
function nextOf(all: HTMLElement[], key: string): HTMLElement | undefined {
  const at = all.indexOf(document.activeElement as HTMLElement)
  if (key === 'Home') return all[0]
  if (key === 'End') return all.at(-1)
  if (key === 'ArrowDown') return all[(at + 1) % all.length]
  if (key === 'ArrowUp') return all.at(Math.max(at, 0) - 1)
  if (key === ' ' || key.length > 1) return undefined
  const isIt = ({ textContent }: HTMLElement) =>
    textContent?.trim().toLowerCase().startsWith(key.toLowerCase())
  return [...all.slice(at + 1), ...all].find(isIt)
}

/**
 * A list of actions. It opens beside what it belongs to, and on a phone from the bottom edge, where the thumb is.
 * Arrow keys move. Escape, the back button, a tap beside it and pulling it down close it.
 */
export function ActionList({
  label,
  title,
  lang,
  items,
  open,
  place,
  align = 'end',
  onClose,
}: {
  label: string
  /** What the actions are for, in the language of the outlet. */
  title?: string
  lang?: string
  items: MenuEntry[]
  open: boolean
  place: () => Place | undefined
  align?: 'start' | 'end'
  onClose: () => void
}) {
  const menu = useRef<HTMLDialogElement>(null)
  // While the menu leaves, it still shows what it had.
  const entries = useRef<MenuEntry[]>([])
  if (open) entries.current = items
  const latest = useRef(place)
  latest.current = place
  // It stays in its place, also when someone goes on in it with something else.
  const thumb = useRef(false)
  if (open && !menu.current?.open) thumb.current = hasThumb()

  useLayoutEffect(() => {
    const element = menu.current
    if (!element || element.open === open) return
    if (!open) return element.close()
    element.removeAttribute('style')
    element.showModal()
    const from = latest.current()
    if (!from || isAtThumb(element)) return
    element.querySelector<HTMLElement>(buttons)?.focus()
    // It grows with the size of the text, which can be changed in a menu.
    const watch = new ResizeObserver(() => {
      const from = latest.current()
      if (from) put(element, from, align)
    })
    watch.observe(element)
    put(element, from, align)
    return () => watch.disconnect()
  }, [open, align])
  useEffect(() => {
    if (!open) return
    // Someone turned the phone, or its keyboard went away.
    const putAgain = () => {
      menu.current?.removeAttribute('style')
      const from = latest.current()
      if (menu.current && from && !isAtThumb(menu.current)) put(menu.current, from, align)
    }
    addEventListener('resize', putAgain)
    return () => removeEventListener('resize', putAgain)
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
    run: open && thumb.current && isNarrow() ? onClose : undefined,
    weight: 1,
  })

  const move = (event: React.KeyboardEvent) => {
    const all = [...(menu.current?.querySelectorAll<HTMLElement>(buttons) ?? [])]
    const next = nextOf(all, event.key)
    if (!next) return
    event.preventDefault()
    next.focus()
  }

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes a dialog by itself
    <dialog
      ref={menu}
      aria-label={label}
      className="menu"
      data-thumb={thumb.current || undefined}
      onClose={onClose}
      onContextMenu={(event) => {
        event.preventDefault()
        // Android sends this as well while the finger that has opened the menu still lies there.
        const isTouch = (event.nativeEvent as PointerEvent).pointerType === 'touch'
        if (!isTouch && event.target === event.currentTarget) onClose()
      }}
      onClick={(event) => {
        // A click that nothing inside has taken happened beside the menu.
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div role="menu" aria-label={label} tabIndex={-1} className="menu-body" onKeyDown={move}>
        {title && (
          <p className="outside menu-title" dir="auto" lang={lang}>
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
          if ('steps' in item) return <Steps key={item.steps} {...item} />
          return (
            <button
              key={item.id ?? item.label}
              type="button"
              {...(item.checked === undefined
                ? { role: 'menuitem' }
                : { role: 'menuitemcheckbox', 'aria-checked': item.checked })}
              disabled={item.disabled}
              className={cx('menu-item', item.danger && 'text-alert')}
              onClick={() => {
                if (!item.stays) {
                  // The focus goes back to where it was before the action moves it.
                  menu.current?.close()
                  // The event would come too late for an action that is done at once and leaves the page.
                  onClose()
                }
                item.run()
              }}
            >
              {item.icon !== undefined && <span className="menu-icon">{item.icon}</span>}
              <span className="wrap-anywhere min-w-0 flex-1">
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

const Steps = ({ steps, icon, value, less, more }: MenuSteps) => (
  // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be a part of a menu
  <div role="group" aria-label={`${steps}: ${value}`} className="menu-item menu-steps">
    {icon !== undefined && <span className="menu-icon">{icon}</span>}
    <span className="min-w-0 flex-1">
      {steps}
      <span className="block text-muted text-xs">{value}</span>
    </span>
    {(
      [
        [less, t('Smaller'), Minus],
        [more, t('Larger'), Plus],
      ] as const
    ).map(([change, label, Icon]) => (
      <button
        key={label}
        type="button"
        role="menuitem"
        aria-label={label}
        className="icon-button"
        // Without the focus, the arrow keys would no longer move through the menu.
        aria-disabled={!change}
        onClick={change}
      >
        <Icon className="size-[1.1rem]" />
      </button>
    ))}
  </div>
)

/**
 * What was chosen may take its line away, such as a feed that someone leaves. Whoever uses a keyboard or a screen reader
 * goes on at the next line, and not at the beginning of the page.
 */
function useNextLine(button: React.RefObject<HTMLButtonElement | null>): void {
  useLayoutEffect(() => {
    const own = button.current
    const page = location.hash
    return () => {
      const lines = '#main :is(.feed-row, .whole-line, .connection)'
      if (!own || document.activeElement !== own || !own.closest(lines)) return
      const all = [...document.querySelectorAll<HTMLElement>(`${lines} [aria-haspopup="menu"]`)]
      const at = all.indexOf(own)
      setTimeout(() => {
        const next = [all[at + 1], all[at - 1]].find((other) => other?.isConnected)
        // Another page takes the focus by itself, see router.ts.
        const place =
          location.hash === page
            ? (next ?? document.querySelector<HTMLElement>('#main'))
            : undefined
        if (document.activeElement === document.body) place?.focus({ preventScroll: true })
      })
    }
  }, [button])
}

/** A button with a list of actions. */
export function Menu({
  label,
  trigger,
  className = 'icon-button',
  items,
}: {
  label: string
  trigger: ReactNode
  className?: string
  items: MenuEntry[]
}) {
  const button = useRef<HTMLButtonElement>(null)
  useNextLine(button)
  const [open, setOpen] = useState(false)
  /** Where the mouse is, when its right button has opened the menu. */
  const [mouse, setMouse] = useState<Place>()
  // In the desktop app, that works anywhere on the line of a feed or a folder.
  useEffect(() => {
    const line = button.current?.closest<HTMLElement>('.whole-line')
    if (platform().kind !== 'desktop' || !line) return
    const onMenu = (event: MouseEvent) => {
      const { target, clientX: x, clientY: y } = event
      if (target instanceof Element && target.closest('dialog')) return
      event.preventDefault()
      setMouse({ left: x, right: x, top: y, bottom: y })
      setOpen(true)
    }
    line.addEventListener('contextmenu', onMenu)
    return () => line.removeEventListener('contextmenu', onMenu)
  }, [])
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        className={className}
        onClick={() => {
          setMouse(undefined)
          setOpen(true)
        }}
      >
        {trigger}
      </button>
      <ActionList
        label={label}
        items={items}
        open={open}
        place={() => mouse ?? button.current?.getBoundingClientRect()}
        align={mouse && 'start'}
        onClose={() => setOpen(false)}
      />
    </>
  )
}
