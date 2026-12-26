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
import hallDark from '../pictures/data-center/hall-dark.avif'
import hallDarkNarrow from '../pictures/data-center/hall-dark-narrow.avif'
import hallDarkOff from '../pictures/data-center/hall-dark-off.avif'
import hallDarkOffNarrow from '../pictures/data-center/hall-dark-off-narrow.avif'
import hallLight from '../pictures/data-center/hall-light.avif'
import hallLightNarrow from '../pictures/data-center/hall-light-narrow.avif'
import hallLightOff from '../pictures/data-center/hall-light-off.avif'
import hallLightOffNarrow from '../pictures/data-center/hall-light-off-narrow.avif'
import openRack from '../pictures/data-center/rack.avif'
import chart from '../pictures/globe/chart.avif'
import globeDay from '../pictures/globe/day.avif'
import lights from '../pictures/globe/lights.avif'
import relief from '../pictures/globe/relief.avif'
import type { ThemeId } from './index.ts'

export const altitude = { day, clouds, night, mountains }
/** A map, what the earth looks like from above by day and by night, and how steep the ground is. */
export const globe = { chart, day: globeDay, lights, relief }

export const circuit = {
  boardDark,
  boardDarkNarrow,
  boardLight,
  boardLightNarrow,
  chipLeft,
  chipMiddle,
  chipRight,
}

/** The hall with all of its lights and with one of them off, and an open rack with routers. */
export const dataCenter = {
  hallDark,
  hallDarkNarrow,
  hallDarkOff,
  hallDarkOffNarrow,
  hallLight,
  hallLightNarrow,
  hallLightOff,
  hallLightOffNarrow,
  rack: openRack,
}

/** The pictures of all themes with `onDemand`. The apps have to know them before they load such a theme. */
export const onDemand: { [id in ThemeId]?: Record<string, string> } = {
  globe,
  altitude,
  circuit,
  'data-center': dataCenter,
}
