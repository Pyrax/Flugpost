import day from '../pictures/altitude/day.avif'
import clouds from '../pictures/altitude/day-near.avif'
import night from '../pictures/altitude/night.avif'
import mountains from '../pictures/altitude/night-near.avif'
import boardDark from '../pictures/circuit/board-dark.avif'
import boardDarkNarrow from '../pictures/circuit/board-dark-narrow.avif'
import boardLight from '../pictures/circuit/board-light.avif'
import boardLightNarrow from '../pictures/circuit/board-light-narrow.avif'
import chipDarkLeft from '../pictures/circuit/chip-dark-left.avif'
import chipDarkMiddle from '../pictures/circuit/chip-dark-middle.avif'
import chipDarkRight from '../pictures/circuit/chip-dark-right.avif'
import chipLightLeft from '../pictures/circuit/chip-light-left.avif'
import chipLightMiddle from '../pictures/circuit/chip-light-middle.avif'
import chipLightRight from '../pictures/circuit/chip-light-right.avif'
import type { ThemeId } from './index.ts'

export const altitude = { day, clouds, night, mountains }

export const circuit = {
  boardDark,
  boardDarkNarrow,
  boardLight,
  boardLightNarrow,
  chipDarkLeft,
  chipDarkMiddle,
  chipDarkRight,
  chipLightLeft,
  chipLightMiddle,
  chipLightRight,
}

/** The pictures of all themes with `onDemand`. The apps have to know them before they load such a theme. */
export const onDemand: { [id in ThemeId]?: Record<string, string> } = { altitude, circuit }
