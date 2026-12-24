import type { StandardProps } from '@lynx-js/types'
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import type { Spots } from '../router.ts'
import { cx } from './index.tsx'
import { pathTo, photoId, type Rect, rectOf, wait } from './measure.ts'

/** An article comes onto the screen, is there, and leaves again. */
export type Phase = 'before' | 'here' | 'after'

export interface Flight {
  /** The key of the screen. */
  key: number
  phase: Phase
  /** Where the photo and the airship were on the screen below. */
  from?: Spots
  /** Where they are when the article closes, and where the photo above it is right now. */
  to?: Spots
  hero?: Rect
  /** The picture above the article is loaded and knows its place, so the way there can begin. */
  ready(): void
}

export const FlightContext = createContext<Flight>({ key: 0, phase: 'here', ready: () => {} })
export const useFlight = () => useContext(FlightContext)

/** Starts quickly and lands softly. */
export const landing = 'cubic-bezier(0.22, 0.8, 0.24, 1)'

/** How long the parts of an article take to come and to go. */
export const times = { photo: 360, page: 230, back: 300 }

/**
 * What comes softly with the article: first its ground, then the texts on it. On the way back it is the other way
 * round, so that two texts never shine through each other.
 */
export function arriving(phase: Phase, part: 'ground' | 'text'): Record<string, string | number> {
  if (part === 'ground')
    return {
      opacity: phase === 'here' ? 1 : 0,
      ...(phase === 'before'
        ? {}
        : {
            transition: `opacity ${phase === 'here' ? '130ms ease-out' : '200ms ease-in-out 50ms'}`,
          }),
    }
  return {
    opacity: phase === 'here' ? 1 : 0,
    transform: `translateY(${phase === 'before' ? 44 : phase === 'after' ? 16 : 0}px)`,
    ...(phase === 'here'
      ? { transition: `opacity 170ms ease-out 80ms, transform 360ms ${landing} 40ms` }
      : phase === 'after'
        ? { transition: 'opacity 90ms ease-in, transform 200ms ease-in' }
        : {}),
  }
}

/** The photo above an article. It moves there from the photo that was tapped, and back again. */
export function Fly({
  children,
  className,
  style,
  fit,
  ms = times.photo,
}: {
  children: (onReady: () => void) => ReactNode
  className?: string
  style?: StandardProps['style']
  fit?: 'cover' | 'contain'
  ms?: number
}) {
  const { key, phase, from, to, hero, ready } = useFlight()
  const [own, setOwn] = useState<Rect>()
  const isLoaded = useRef(false)
  const id = photoId(key, 'hero')
  const start = from?.photo
  const measure = async () => {
    if (!start || own) return
    // The place is known once the page has been laid out.
    setOwn((await rectOf(id)) ?? start)
    await wait(34)
    if (isLoaded.current) ready()
  }
  const onReady = () => {
    isLoaded.current = true
    if (!start || own) ready()
  }
  const end = to?.photo
  const path =
    phase === 'before' && start && own
      ? pathTo(own, start, fit)
      : phase === 'after' && end && hero
        ? pathTo(hero, end, fit)
        : 'translate(0px, 0px) scale(1)'
  const flies = phase === 'after' ? Boolean(end && hero) : Boolean(start)
  return (
    <view
      id={id}
      className={className}
      bindlayoutchange={() => void measure()}
      style={{
        ...(style as object),
        ...(flies
          ? {
              transform: path,
              ...(phase === 'here'
                ? { opacity: 1, transition: `transform ${ms}ms ${landing}` }
                : phase === 'after'
                  ? // At the end it dissolves into the photo it came from, which may be cut a little differently.
                    {
                      opacity: 0,
                      transition: `transform ${times.back - 40}ms ${landing}, opacity 90ms linear ${times.back - 100}ms`,
                    }
                  : { opacity: 0 }),
            }
          : arriving(phase, 'text')),
      }}
    >
      {children(onReady)}
    </view>
  )
}

const bands = [0, 1, 2, 3, 4, 5]
/** How long a screen flickers, and when the new picture takes over. */
const flicker = { all: 480, change: 230 }

/** A screen flickers. While it does, strips of the new picture jump over the old one, until the new one holds. */
export function Glitch({
  src,
  before,
  tint = 'glitch-cool',
  className,
  children,
}: {
  src: string
  /** The old picture. Without it, the new one is there from the beginning. */
  before?: ReactNode
  tint?: string
  className?: string
  /** The new picture. */
  children?: ReactNode
}) {
  const [step, setStep] = useState<'old' | 'new' | 'over'>(before ? 'old' : 'new')
  useEffect(() => {
    const timers = [
      setTimeout(() => setStep((now) => (now === 'old' ? 'new' : now)), flicker.change),
      setTimeout(() => setStep('over'), flicker.all),
    ]
    return () => timers.forEach(clearTimeout)
  }, [])
  return (
    <view className={cx('overflow-hidden', className)}>
      {children}
      {step === 'old' ? before : null}
      {step === 'over'
        ? null
        : bands.map((band) => (
            <view
              key={String(band)}
              className={`absolute left-0 w-full overflow-hidden glitch-${band % 3}`}
              style={{ top: `${(band * 100) / 6}%`, height: '17%' }}
            >
              <image
                src={src}
                mode="aspectFill"
                className="absolute left-0 w-full"
                style={{ top: `${(-band * 10000) / 17 / 6}%`, height: `${10000 / 17}%` }}
              />
              <view className={cx('absolute inset-0', tint)} />
            </view>
          ))}
      {step === 'over' ? null : <view className="absolute inset-0 bg-scrim glitch-dim" />}
    </view>
  )
}
