import { t } from '@flugpost/app/language'
import { dismiss, freeToast, holdToast, toasts, undoLast } from '@flugpost/app/toast'
import { TriangleAlert } from 'lucide-react'
import { type CSSProperties, useEffect, useLayoutEffect, useRef } from 'react'
import { pageBox } from '../app/scroll.ts'
import { say } from '../app/wait.ts'
import { Spinner } from './index.tsx'

/** The short messages at the bottom. Every theme gives them a ground of its own. */
export function Toasts() {
  const list = toasts.use()
  const box = useRef<HTMLDivElement>(null)
  const latest = useRef(list)
  latest.current = list
  const newest = list.at(-1)?.id
  const heard = useRef(0)
  // As a popover the messages also show above an open dialog, but only above those that were open before.
  useLayoutEffect(() => {
    const popover = box.current
    if (!popover) return
    if (popover.matches(':popover-open')) popover.hidePopover()
    if (newest === undefined) return
    popover.showPopover()
    // Whoever only hears the page is inside of the window, and this is not. When a message leaves, the one before it is
    // the newest again, and was heard already.
    if (newest > heard.current && document.querySelector('dialog[open]'))
      say(latest.current.at(-1)?.text ?? '')
    heard.current = Math.max(heard.current, newest)
    // All of their animations start again with that, so those of older messages go on from where they were.
    latest.current.forEach(({ at, held }, index) => {
      for (const animation of popover.children[index]?.getAnimations({ subtree: true }) ?? [])
        animation.currentTime = (held?.since ?? Date.now()) - at
    })
  }, [newest])
  // An open window or menu blocks every click beside it. A click on a message above it would only close it.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const { clientX: x, clientY: y, target } = event
      if (!(target instanceof HTMLDialogElement)) return
      const button = [...(box.current?.querySelectorAll('button') ?? [])].find((button) => {
        const { left, right, top, bottom } = button.getBoundingClientRect()
        return x > left && x < right && y > top && y < bottom
      })
      if (!button) return
      event.stopPropagation()
      button.click()
    }
    addEventListener('click', onClick, { capture: true })
    return () => removeEventListener('click', onClick, { capture: true })
  }, [])
  /** What had the focus before a button here. */
  const before = useRef<Element>(null)
  const giveBack = () => {
    const last = before.current?.isConnected ? before.current : pageBox()
    if (last instanceof HTMLElement) last.focus({ preventScroll: true })
  }
  return (
    <div ref={box} popover="manual" className="toasts" role="status">
      {list.map(({ id, text, tone, undo, action, stay, held, isLeaving }) => (
        <div
          key={id}
          className="toast"
          data-tone={tone}
          data-runs={Boolean(undo || action)}
          data-held={Boolean(held)}
          data-leaving={isLeaving}
          style={{ '--stay': `${stay}ms` } as CSSProperties}
          // A finger enters when it touches the message, and leaves when it is lifted.
          onPointerEnter={() => holdToast(id, 'pointer')}
          onPointerLeave={() => freeToast(id, 'pointer')}
        >
          <span className="toast-mark" aria-hidden="true">
            {tone === 'busy' && <Spinner />}
            {tone === 'error' && <TriangleAlert className="size-4" />}
          </span>
          <span className="toast-body">
            <span className="toast-text">{text}</span>
            {(undo || action) && (
              <button
                type="button"
                className="toast-button"
                onFocus={({ relatedTarget }) => {
                  if (!box.current?.contains(relatedTarget)) before.current = relatedTarget
                  holdToast(id, 'focus')
                }}
                onBlur={() => freeToast(id, 'focus')}
                onClick={({ currentTarget }) => {
                  if (document.activeElement === currentTarget) giveBack()
                  if (undo) undoLast(id)
                  else dismiss(id)
                  action?.run()
                }}
              >
                {undo ? t('Undo') : action?.label}
              </button>
            )}
          </span>
          <i className="toast-time" aria-hidden="true" />
        </div>
      ))}
    </div>
  )
}
