import type { Settings } from './settings.ts'

type Choices = Settings['notifications']

export function isQuiet(
  { quiet, quietFrom, quietTo }: Choices,
  timeZone: string,
  now: number,
): boolean {
  if (!quiet || quietFrom === quietTo) return false
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(now)
  return quietFrom < quietTo
    ? time >= quietFrom && time < quietTo
    : time >= quietFrom || time < quietTo
}

/** Everything that makes a sound or lights up a screen waits until the morning, unless alerts may come through. */
export const isHeld = (choices: Choices, timeZone: string, now: number, kind: string) =>
  !(kind === 'alert' && choices.alertsAnytime) && isQuiet(choices, timeZone, now)
