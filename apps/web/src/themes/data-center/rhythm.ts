/*
 * When something blinks or fails in the hall. All of it goes by the count of the same slow beat, and nothing depends on
 * chance.
 */

/** Milliseconds from one beat to the next. */
export const beat = 130

/** The same number between 0 and 1 for the same place and time, whatever happened before. */
function noise(place: number, time: number): number {
  const mixed = Math.imul(place + 1, 374_761_393) ^ Math.imul(time + 1, 668_265_263)
  const again = Math.imul(mixed ^ (mixed >>> 13), 1_274_126_177)
  return ((again ^ (again >>> 16)) >>> 0) / 2 ** 32
}

/** Whether a lamp is on. */
type Rhythm = (lamp: number, turn: number) => boolean

/** In the hall, a lamp changes only every few seconds. */
export const slow: Rhythm = (lamp, turn) =>
  noise(lamp, Math.floor((turn + lamp * 5) / 24) + 1) < 0.66

/** The router works: data comes in waves, and about every third port blinks for two seconds while the others wait. */
export const busy: Rhythm = (lamp, turn) => {
  const wave = Math.floor((turn + lamp * 7) / 16)
  if (noise(lamp, wave + 1) < 0.35)
    return noise(lamp, Math.floor((turn + (lamp % 4)) / 4) + 5000) < 0.5
  return noise(lamp, 0) < 0.6
}

/** How dark the light gets with each beat. Most of the time it just burns. */
const spells = [
  [0.6, 0.6, 0, 0, 0, 0.9, 0.4],
  [0.5, 0, 0, 0],
  [1, 1, 0.7, 0, 0, 0, 0.6, 0.6, 0],
  [0.4, 0.4, 0, 0, 0, 0, 0.55],
]
/** Beats from the start of one spell to the next, about 20 seconds. */
const between = 160

/** How much of the light is gone at a time, between 0 and 1. */
export function dimAt(turn: number): number {
  const round = Math.floor(turn / between)
  // Soon for whoever comes in, and then not always after the same time, or it would look like a machine.
  const start = round === 0 ? 16 : Math.floor(noise(round, 1) * (between - 12))
  const spell = spells[Math.floor(noise(round, 2) * spells.length)] ?? []
  return spell[(turn % between) - start] ?? 0
}
