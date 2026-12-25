import type { Settings } from './settings.ts'

type Choices = Settings['notifications']

const timeIn = (timeZone: string, now: number) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }).format(now)

export function isQuiet(
  { quiet, quietFrom, quietTo }: Choices,
  timeZone: string,
  now: number,
): boolean {
  if (!quiet || quietFrom === quietTo) return false
  const time = timeIn(timeZone, now)
  return quietFrom < quietTo
    ? time >= quietFrom && time < quietTo
    : time >= quietFrom || time < quietTo
}

/** Everything that makes a sound or lights up a screen waits until the morning, unless alerts may come through. */
export const isHeld = (choices: Choices, timeZone: string, now: number, kind: string) =>
  !(kind === 'alert' && choices.alertsAnytime) && isQuiet(choices, timeZone, now)

/** Since when alerts have been waiting for the morning, if they do now. */
export function quietSince(choices: Choices, timeZone: string, now: number): number | undefined {
  if (!isHeld(choices, timeZone, now, 'alert')) return undefined
  const [from = 0, time = 0] = [choices.quietFrom, timeIn(timeZone, now)].map((text) => {
    const [hours = 0, minutes = 0] = text.split(':').map(Number)
    return hours * 60 + minutes
  })
  const minute = 60_000
  return now - (now % minute) - ((time - from + 24 * 60) % (24 * 60)) * minute
}
