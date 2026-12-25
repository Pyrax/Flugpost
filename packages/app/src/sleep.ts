import { useEffect, useState } from 'react'
import { t } from './language.ts'
import { store } from './store.ts'

/** After how many minutes everything falls silent, or with the end of an episode. */
export type Nap = number | 'end'

interface Timer {
  nap: Nap
  /** When it is over. With an episode, whoever plays it corrects this. */
  at: number
}
export const timer = store<Timer | undefined>(undefined)

/** Each hears how many milliseconds are left, and says whether something of its own still plays. */
const players = new Set<(left: number) => boolean>()
export const onNap = (hear: (left: number) => boolean) => void players.add(hear)

let clock: ReturnType<typeof setInterval> | undefined

export function setNap(nap?: Nap, at = Date.now() + Number(nap) * 60_000): void {
  clearInterval(clock)
  if (nap !== undefined) clock = setInterval(lookAtTimer, 1000)
  timer.set(nap === undefined ? undefined : { nap, at })
}

export const isTimeOver = () => Number(timer.get()?.at) <= Date.now()

/** What plays calls this too, because the clocks of a page that nobody sees may be slow. */
export function lookAtTimer(): void {
  const now = timer.get()
  if (!now) return
  const isHeard = [...players].map((hear) => hear(now.at - Date.now())).includes(true)
  if (isTimeOver() && !isHeard) setNap()
}

/** For whoever starts something after the time has passed in a break. */
export const forgetOldTimer = () => {
  if (isTimeOver()) setNap()
}

const minutesLeft = () => Math.max(1, Math.ceil((Number(timer.get()?.at) - Date.now()) / 60_000))

/** "Stops in 12 min", as long as there is a timer. */
export function useTimeLeft(): string | undefined {
  const isOn = Boolean(timer.use())
  const [, setMinutes] = useState(0)
  useEffect(() => {
    if (!isOn) return
    const look = setInterval(() => setMinutes(minutesLeft()), 1000)
    return () => clearInterval(look)
  }, [isOn])
  return isOn ? t('Stops in {n} min', { n: minutesLeft() }) : undefined
}

const nameOf = (nap?: Nap) =>
  nap === undefined
    ? t('Off')
    : nap === 'end'
      ? t('At the end of the episode')
      : t('{n} minutes', { n: nap })

/** What a menu offers. */
export const napChoices = (choose: (nap?: Nap) => void, hasEnd = false) => [
  { heading: t('Sleep timer') },
  ...[undefined, 15, 30, 45, 60, ...(hasEnd ? (['end'] as const) : [])].map((nap) => ({
    label: nameOf(nap),
    checked: nap === timer.get()?.nap,
    run: () => choose(nap),
  })),
]
