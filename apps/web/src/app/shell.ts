import { chatPanel } from '@flugpost/app/chat'
import { useEffect } from 'react'
import { finishMoves } from './moves.ts'
import { isNarrow } from './platform.ts'
import { useRoute } from './router.ts'
import { mode } from './theme.ts'
import { wait } from './wait.ts'

/** The app of a phone around this page. A browser and the desktop app have none. */
interface Shell {
  /** Whether the symbols of the phone above and below should be dark, and the color behind the page. */
  bars(isDarkAbove: boolean, isDarkBelow: boolean, ground: string): void
  /** The first screen is there, so the start picture can go. */
  ready(): void
}

/** See MainActivity.kt in apps/desktop. */
interface AndroidShell extends Shell {
  /** What the bars of Android cover: top, right, bottom and left. Then the height of the keyboard. */
  insets(): string
  /** Where the page has to go at the start. Later an event "arrival" brings it along. */
  takePath(): string
  /** Whether the page is only visible for a moment so that it does not fall asleep. */
  isWaking(): boolean
}

interface Around {
  FlugpostShell?: AndroidShell
  __TAURI_INTERNALS__?: { invoke(command: string, args?: object): Promise<unknown> }
}
const { FlugpostShell, __TAURI_INTERNALS__: tauri } = window as Around
export const androidShell = FlugpostShell

/** iPads call themselves Macs, but no Mac has a screen to touch. */
const isApple = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1

/** See Frame.swift in apps/desktop. Everything that has to wait for an answer is in client/phone.ts. */
const iphone: Shell | undefined =
  isApple && tauri
    ? {
        bars: (isDarkAbove, _, ground) =>
          void tauri.invoke('plugin:phone|bars', { isDarkAbove, ground }).catch(console.error),
        ready: () => void tauri.invoke('plugin:phone|ready').catch(console.error),
      }
    : undefined

export const isIphone = Boolean(iphone)
export const shell = androidShell ?? iphone

const sides = ['top', 'right', 'bottom', 'left']
const root = document.documentElement

if (androidShell) {
  const fit = () => {
    const sizes = androidShell.insets().split(' ')
    for (const [index, side] of sides.entries())
      root.style.setProperty(`--inset-${side}`, `${sizes[index]}px`)
    // The thin line for gestures has half the height of the three buttons.
    root.toggleAttribute('data-buttons', Number(sizes[2]) > 40)
    root.toggleAttribute('data-keyboard', Number(sizes[4]) > 0)
  }
  fit()
  addEventListener('insets', fit)
  // The web view enlarges the letters after everything else is worked out, and tells nobody.
  const probe = document.createElement('i')
  probe.hidden = true
  probe.style.fontSize = '10px'
  root.append(probe)
  const measure = () => {
    if (!document.hidden)
      root.style.setProperty(
        '--zoom',
        `${Number.parseFloat(getComputedStyle(probe).fontSize) / 10}`,
      )
  }
  measure()
  addEventListener('insets', measure)
  document.addEventListener('visibilitychange', measure)
}

if (shell) {
  root.dataset.shell = androidShell ? 'android' : 'iphone'
  // The keyboard makes the page smaller. The field that it writes in stays in sight.
  addEventListener('resize', () => {
    const field = document.activeElement
    const isWriting = Boolean(field?.matches('input, textarea'))
    if (isIphone)
      root.toggleAttribute('data-keyboard', isWriting && innerHeight < screen.height * 0.75)
    if (isWriting) field?.scrollIntoView({ block: 'nearest' })
  })
}

let brush: CanvasRenderingContext2D | null | undefined

/** Red, green and blue of any color of CSS. The theme of a plugin may write it as "oklch(…)". */
function mix(color: string): number[] {
  brush ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!brush) return []
  brush.clearRect(0, 0, 1, 1)
  brush.fillStyle = color.trim()
  brush.fillRect(0, 0, 1, 1)
  return [...brush.getImageData(0, 0, 1, 1).data.slice(0, 3)]
}

/** Whether an element writes in a color that is closer to black than to white. */
function writesDark(element: Element | null): boolean {
  const [red = 0, green = 0, blue = 0] = mix(getComputedStyle(element ?? document.body).color)
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 140
}

const isInSight = (element: Element) => {
  const { top, bottom, left, right } = element.getBoundingClientRect()
  return right > Math.max(0, left) && left < innerWidth && bottom > 0 && top < innerHeight
}

let isShown = false

/** The start picture goes when the first screen is complete with its letters and photos. A slow photo comes later. */
async function show(shell: Shell): Promise<void> {
  if (isShown) return
  isShown = true
  const photos = [...document.images].filter(isInSight).map((photo) => photo.decode())
  await Promise.race([Promise.allSettled([document.fonts.ready, ...photos]), wait(400)])
  // Nobody could see how it all moved in, so it is in its place already.
  finishMoves(document.documentElement)
  shell.ready()
}

/** The symbols of the phone have the color of the text beside them, and that is what lies on top of the page. */
export function showBars(): void {
  if (!shell) return
  const above =
    document.querySelector('.large[open]') ??
    (isNarrow() ? document.querySelector('.chat-panel') : undefined) ??
    document.querySelector('.app[data-alone] .reader-tools') ??
    document.querySelector('.top')
  const ground = mix(getComputedStyle(document.documentElement).getPropertyValue('--bg'))
  const code = `#${ground.map((part) => part.toString(16).padStart(2, '0')).join('')}`
  shell.bars(writesDark(above), writesDark(document.body), code)
}

export function useShell(isReady: boolean): void {
  // These change the colors on the page.
  useRoute()
  mode.use()
  // On a phone the assistant covers the whole page.
  chatPanel.use()
  useEffect(() => {
    if (!shell || !isReady) return
    // Waits for the styles of a new screen or theme.
    let frame = requestAnimationFrame(() => {
      showBars()
      // The start picture goes when there is something to read, and not when the page still fetches it.
      const wait = () => {
        if (document.querySelector('.main .loading')) frame = requestAnimationFrame(wait)
        else void show(shell)
      }
      wait()
    })
    return () => cancelAnimationFrame(frame)
  })
}
