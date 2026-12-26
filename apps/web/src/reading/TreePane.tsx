import { t } from '@flugpost/app/language'
import { ChartNoAxesColumn, Compass } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { treeOver } from '../app/beside.ts'
import { pathOf, type Route, useLayer } from '../app/router.ts'
import { PointedFeed } from '../mouse/late.tsx'
import { Tree } from './Tree.tsx'

const close = () => treeOver.set(false)

/** The lists, all feeds and what can be done with them. */
export function TreePane({ route, isOver }: { route: Route; isOver: boolean }) {
  const pane = useRef<HTMLElement>(null)
  useLayer(isOver, close)
  // Before it leaves the page, the focus is still in it.
  useLayoutEffect(() => {
    if (!isOver) return
    const before = document.activeElement
    pane.current?.querySelector<HTMLElement>('a')?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      // A menu or a window above it closes first.
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return
      event.preventDefault()
      // The assistant beside it stays open.
      event.stopPropagation()
      close()
    }
    // What lies below cannot be seen, so nothing there may have the focus.
    const onFocus = ({ target }: FocusEvent) => {
      const isBelow = target instanceof Element && target.closest('.reading')
      if (isBelow && !pane.current?.contains(target)) close()
    }
    addEventListener('keydown', onKey, { capture: true })
    addEventListener('focusin', onFocus)
    return () => {
      removeEventListener('keydown', onKey, { capture: true })
      removeEventListener('focusin', onFocus)
      if (pane.current?.contains(document.activeElement) && before instanceof HTMLElement)
        before.focus({ preventScroll: true })
    }
  }, [isOver])
  const page = (id: string, label: string, Icon: typeof Compass) => (
    <a
      href={pathOf({ view: 'feeds', id })}
      aria-current={route.view === 'feeds' && route.id === id ? 'page' : undefined}
      className="tree-row"
    >
      <Icon aria-hidden className="size-4 flex-none" /> {t(label)}
    </a>
  )
  return (
    <>
      {/* Closing it earlier would let the tap go through to what lies below. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it too */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only for a mouse or a finger */}
      {isOver && <div className="tree-shade" onClick={close} />}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Enter clicks a link by itself, and Escape closes this */}
      <aside
        ref={pane}
        className="pane tree"
        data-over={isOver}
        onClick={({ target }) => {
          // A link to the page that is open already leads nowhere else.
          const link = isOver && target instanceof Element && target.closest('a')
          if (link && link.getAttribute('href') === pathOf(route)) close()
        }}
      >
        <div className="pane-scroll relative px-3 pb-6">
          <PointedFeed />
          <Tree route={route} />
        </div>
        <nav aria-label={t('More')} className="tree-foot">
          {page('discover', 'Discover', Compass)}
          {page('statistics', 'Statistics', ChartNoAxesColumn)}
        </nav>
      </aside>
    </>
  )
}
