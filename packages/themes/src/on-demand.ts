import day from '../pictures/altitude/day.avif'
import clouds from '../pictures/altitude/day-near.avif'
import night from '../pictures/altitude/night.avif'
import mountains from '../pictures/altitude/night-near.avif'
import boardDark from '../pictures/circuit/board-dark.avif'
import boardDarkNarrow from '../pictures/circuit/board-dark-narrow.avif'
import boardLight from '../pictures/circuit/board-light.avif'
import boardLightNarrow from '../pictures/circuit/board-light-narrow.avif'
import chipLeft from '../pictures/circuit/chip-left.avif'
import chipMiddle from '../pictures/circuit/chip-middle.avif'
import chipRight from '../pictures/circuit/chip-right.avif'
import type { ThemeId } from './index.ts'

export const altitude = { day, clouds, night, mountains }

export const circuit = {
  boardDark,
  boardDarkNarrow,
  boardLight,
  boardLightNarrow,
  chipLeft,
  chipMiddle,
  chipRight,
}

/** The pictures of all themes with `onDemand`. The apps have to know them before they load such a theme. */
export const onDemand: { [id in ThemeId]?: Record<string, string> } = { altitude, circuit }
