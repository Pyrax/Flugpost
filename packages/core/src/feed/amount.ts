const day = 86_400_000
const hour = 3_600_000

/** From this many articles a day it matters before someone follows a feed. Most send about three. */
const many = 20
/** Said in round numbers, because one day is not like the other. */
const steps = [20, 30, 50, 80, 100, 150, 200, 300, 500]

/**
 * About how many articles a feed sends each day, when that is a lot. Most feeds hold only their newest articles, and
 * some keep a few old ones among them, so the busiest of three spans counts. Nothing is said about a feed that only
 * reaches back a few hours, sends most of them at once or stamps them all with the time of the visit. The night is
 * quiet, so what arrived within eight hours of a day counts as half of it.
 */
export function articlesPerDay(times: (number | undefined)[], now: number): number | undefined {
  const known = times
    .filter((time): time is number => time !== undefined && time > 0 && time <= now)
    .sort((a, b) => a - b)
  const span = now - (known[0] ?? now)
  if (known.length < many || span < day / 4) return undefined
  const half = Math.floor(known.length / 2)
  if (known.some((time, index) => (known[index + half] ?? Number.POSITIVE_INFINITY) - time < hour))
    return undefined
  const whole = Math.max(span, Math.min(day, 1.5 * span))
  const paces = [1, 3, 7].map((days) => {
    const inside = known.filter((time) => time > now - days * day).length
    return (inside * day) / Math.min(days * day, whole)
  })
  const pace = Math.max(...paces)
  if (pace < many) return undefined
  return steps.reduce((best, step) =>
    Math.abs(Math.log(step / pace)) < Math.abs(Math.log(best / pace)) ? step : best,
  )
}
