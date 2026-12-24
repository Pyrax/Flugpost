import { t } from '@flugpost/app/language'
import { knowsSwipes, swipeHints, swipes } from '@flugpost/app/swipes'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isTouch } from '../app/platform.ts'
import { keepTaps } from '../ui/taps.ts'
import { articleAt, useQuickActions } from './quick.tsx'

const far = 84
const slack = 14
const back = 200

type Quick = NonNullable<ReturnType<ReturnType<typeof useQuickActions>>['read']>
interface Swipe {
  isRight: boolean
  /** What letting go would do. */
  action: Quick
  /** The place of the article in the page that scrolls. */
  place: { top: number; left: number; width: number; height: number }
}

function placeIn(box: Element, row: Element): Swipe['place'] {
  const outer = box.getBoundingClientRect()
  const { top, left, width, height } = row.getBoundingClientRect()
  return { top: top - outer.top + box.scrollTop, left: left - outer.left, width, height }
}

/**
 * Lets the articles around it move with the finger, in a list and on Home. What letting go would do shows beside the
 * article. The settings say what each side does.
 */
export function Swipes() {
  const under = useRef<HTMLDivElement>(null)
  const [swipe, setSwipe] = useState<Swipe>()
  const actionsOf = useQuickActions()
  const actionOf = (row: Element, isRight: boolean) => {
    const article = articleAt(row)
    const name = swipes.get()[isRight ? 'right' : 'left']
    return article && name !== 'nothing' ? actionsOf(article)[name] : undefined
  }
  const latest = useRef(actionOf)
  latest.current = actionOf

  useEffect(() => {
    const box = under.current?.parentElement
    if (!box) return
    let row: HTMLElement | null = null
    let from = { x: 0, id: 0 }
    let now: Swipe | undefined
    let timer: ReturnType<typeof setTimeout> | undefined

    const move = (by: number, isLetGo = false) => {
      row?.style.setProperty('transition', isLetGo ? `transform ${back}ms ease-out` : 'none')
      row?.style.setProperty('transform', `translateX(${by}px)`)
      under.current?.style.setProperty('--by', `${Math.abs(by)}px`)
    }
    const clear = () => {
      clearTimeout(timer)
      row?.style.removeProperty('transition')
      row?.style.removeProperty('transform')
      row = null
      now = undefined
      setSwipe(undefined)
    }
    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' || !event.isPrimary) return
      if (row) clear()
      row =
        event.target instanceof Element ? event.target.closest<HTMLElement>('.row, .story') : null
      from = { x: event.clientX, id: event.pointerId }
    }
    const onMove = (event: PointerEvent) => {
      if (!row || event.pointerId !== from.id || timer !== undefined) return
      const moved = event.clientX - from.x
      if (!now && Math.abs(moved) < slack) return
      const isRight = moved > 0
      if (now?.isRight !== isRight) {
        const action = latest.current(row, isRight)
        // Nothing moves to a side that does nothing.
        if (!action) return now ? move(0) : undefined
        now = { action, isRight, place: now?.place ?? placeIn(box, row) }
        setSwipe(now)
      }
      // Beyond the point that counts, the row follows more slowly.
      const free = Math.max(-far, Math.min(far, moved))
      move(free + (moved - free) * 0.25)
      under.current?.toggleAttribute('data-ready', Math.abs(moved) >= far)
    }
    const onEnd = (event: PointerEvent) => {
      if (!row || event.pointerId !== from.id || timer !== undefined) return
      if (!now) {
        row = null
        return
      }
      keepTaps()
      const moved = event.clientX - from.x
      if (event.type === 'pointerup' && Math.abs(moved) >= far && moved > 0 === now.isRight) {
        now.action.run()
        knowsSwipes.set(true)
      }
      move(0, true)
      timer = setTimeout(() => {
        clear()
        timer = undefined
      }, back)
    }
    box.addEventListener('pointerdown', onDown)
    box.addEventListener('pointermove', onMove)
    box.addEventListener('pointerup', onEnd)
    box.addEventListener('pointercancel', onEnd)
    return () => {
      clear()
      box.removeEventListener('pointerdown', onDown)
      box.removeEventListener('pointermove', onMove)
      box.removeEventListener('pointerup', onEnd)
      box.removeEventListener('pointercancel', onEnd)
    }
  }, [])

  // Letting go changes the article at once, but the sign keeps saying what happened.
  return (
    <div
      ref={under}
      className="swipe"
      data-side={swipe?.isRight ? 'right' : 'left'}
      hidden={!swipe}
      aria-hidden="true"
      style={swipe?.place}
    >
      {swipe?.action.icon}
      {swipe?.action.short}
    </div>
  )
}

/** Says once what a finger can do, because nothing on the screen shows it. */
export function SwipeHint() {
  const choice = swipes.use()
  const [isShown, setShown] = useState(false)
  // It does not go away under the finger that just swiped, only with the next look at the page.
  useLayoutEffect(() => setShown(!knowsSwipes.get() && isTouch()), [])
  if (!isShown) return null
  return (
    <div className="swipe-hint">
      <p>
        {swipeHints(choice).map((hint) => (
          <span key={hint}>{hint}</span>
        ))}
      </p>
      <button
        type="button"
        className="link"
        onClick={() => {
          knowsSwipes.set(true)
          setShown(false)
        }}
      >
        {t('Got it')}
      </button>
    </div>
  )
}
