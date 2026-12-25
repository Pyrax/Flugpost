import { t } from '@flugpost/app/language'
import { dismiss, keepToast, leaveIn, toasts, undoLast } from '@flugpost/app/toast'
import { TriangleAlert } from 'lucide-react'
import { type CSSProperties, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Spinner } from './index.tsx'
import { windows } from './windows.ts'

/** The short messages at the bottom. Every theme gives them a ground of its own. */
export function Toasts() {
  const list = toasts.use()
  const box = useRef<HTMLDivElement>(null)
  const latest = useRef(list)
  latest.current = list
  const newest = list.at(-1)?.id
  const open = windows.use()
  const place = useRef<{ newest?: number; dialog?: HTMLDialogElement }>({})
  const last = place.current
  // They stay below a dialog that opens after them, because there they would cover its buttons.
  const isStaying = newest !== undefined && newest === last.newest
  if (!isStaying || (last.dialog && !open.includes(last.dialog)))
    place.current = { newest, dialog: open.at(-1) }
  const { dialog } = place.current
  // As a popover the messages also show above an open dialog, but only above those that were open before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: in another dialog, they begin anew
  useLayoutEffect(() => {
    const popover = box.current
    if (!popover) return
    if (popover.matches(':popover-open')) popover.hidePopover()
    if (newest === undefined) return
    popover.showPopover()
    // All of their animations start again with that, so those of older messages go on from where they were.
    latest.current.forEach(({ at }, index) => {
      for (const animation of popover.children[index]?.getAnimations({ subtree: true }) ?? [])
        animation.currentTime = Date.now() - at
    })
  }, [newest, dialog])
  const messages = (
    <div ref={box} popover="manual" className="toasts" role="status">
      {list.map(({ id, text, tone, undo, action, stay, isLeaving }) => (
        <div
          key={id}
          className="toast"
          data-tone={tone}
          data-runs={Boolean(undo || action)}
          data-leaving={isLeaving}
          style={{ '--stay': `${stay}ms` } as CSSProperties}
          onPointerEnter={({ pointerType }) => pointerType === 'mouse' && keepToast(id)}
          onPointerLeave={({ pointerType }) =>
            pointerType === 'mouse' && tone !== 'busy' && leaveIn(id, 2500)
          }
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
                onClick={() => {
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
  // Beside an open dialog, their buttons would not react.
  return dialog ? createPortal(messages, dialog) : messages
}
