import { t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { Check, type IconNode } from 'lucide'
import { type ComponentType, useEffect, useState } from 'react'
import { around } from '../look.ts'
import { CloseButton, cx, Icon, Tap } from './index.tsx'

export type Item =
  | 'line'
  | { heading: string }
  | {
      label: string
      about?: string
      icon?: IconNode
      /** Shows a mark. The sheet then stays open, for choices that belong together. */
      checked?: boolean
      danger?: boolean
      disabled?: boolean
      run: () => void
    }

interface Sheet {
  title?: string
  items?: Item[]
  /** Anything else. */
  Body?: ComponentType<{ close: () => void }>
}

const sheet = store<(Sheet & { key: number }) | undefined>(undefined)
let next = 1

export const openSheet = (content: Sheet) => sheet.set({ ...content, key: next++ })
export const closeSheet = () => sheet.set(undefined)
export const hasSheet = () => sheet.get() !== undefined

/** Asks before something is gone for good. */
export const ask = (
  title: string,
  text: string,
  action: { label: string; danger?: boolean; run: () => void },
) =>
  openSheet({
    title,
    items: [{ heading: text }, action, { label: t('Cancel'), run: () => {} }],
  })

/** Menus and small questions come up from the lower edge, where the thumb is. */
export function Sheets() {
  const now = sheet.use()
  // The old sheet stays a moment longer, to move out of sight.
  const [shown, setShown] = useState(now)
  useEffect(() => {
    if (now) return setShown(now)
    const timer = setTimeout(() => setShown(undefined), 200)
    return () => clearTimeout(timer)
  }, [now])
  const { insets } = around.use()
  const current = now ?? shown
  if (!current) return null
  const { title, items, Body } = current
  const leaving = !now
  return (
    <view className="absolute inset-0" style={{ zIndex: 40 }}>
      <view
        className={cx('absolute inset-0 bg-shade', leaving ? 'fade-out' : 'fade-in')}
        bindtap={closeSheet}
        accessibility-element={false}
      />
      <view
        key={current.key}
        className={cx(
          'absolute right-0 bottom-0 left-0 flex flex-col overflow-hidden bg-panel',
          leaving ? 'sink' : 'rise',
        )}
        style={{ borderTopLeftRadius: '14px', borderTopRightRadius: '14px', maxHeight: '86%' }}
      >
        {title ? (
          <view className="flex flex-row items-center justify-between pt-2 pr-2 pl-5">
            <text className="min-w-0 flex-1 font-head text-lg text-ink leading-head">{title}</text>
            <CloseButton onTap={closeSheet} />
          </view>
        ) : (
          <view className="h-3" />
        )}
        <scroll-view scroll-orientation="vertical" style={{ flexShrink: 1 }}>
          {Body ? <Body close={closeSheet} /> : null}
          {items ? <Entries items={items} /> : null}
          <view style={{ height: `${insets.bottom + 14}px` }} />
        </scroll-view>
      </view>
    </view>
  )
}

export const Entries = ({ items }: { items: Item[] }) => (
  <view className="flex flex-col">
    {items.map((item, index) => (
      <Entry
        key={typeof item === 'object' && 'label' in item ? item.label : `${index}`}
        item={item}
      />
    ))}
  </view>
)

function Entry({ item }: { item: Item }) {
  if (item === 'line') return <view className="mx-5 my-1.5 bg-line" style={{ height: '1px' }} />
  if ('heading' in item)
    return <text className="px-5 pt-2 pb-1.5 text-muted text-sm leading-snug">{item.heading}</text>
  const { label, about, icon, checked, danger, disabled, run } = item
  const color = danger ? 'alert' : 'ink'
  return (
    <Tap
      disabled={disabled}
      chosen={checked}
      onTap={() => {
        // Marks can be changed one after the other. Everything else closes the sheet.
        if (checked === undefined) closeSheet()
        run()
      }}
      className={cx('flex flex-row items-center gap-3.5 px-5 py-3', disabled && 'opacity-50')}
    >
      {icon ? <Icon icon={icon} color={danger ? 'alert' : 'muted'} /> : null}
      <view className="flex min-w-0 flex-1 flex-col gap-0.5">
        <text className={cx('text-base leading-snug', danger ? 'text-alert' : 'text-ink')}>
          {label}
        </text>
        {about ? <text className="text-muted text-sm leading-snug">{about}</text> : null}
      </view>
      {checked ? <Icon icon={Check} color={danger ? color : 'accent'} /> : null}
    </Tap>
  )
}
