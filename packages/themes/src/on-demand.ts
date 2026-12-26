import day from '../pictures/altitude/day.avif'
import clouds from '../pictures/altitude/day-near.avif'
import night from '../pictures/altitude/night.avif'
import mountains from '../pictures/altitude/night-near.avif'
import chart from '../pictures/globe/chart.avif'
import globeDay from '../pictures/globe/day.avif'
import lights from '../pictures/globe/lights.avif'
import type { ThemeId } from './index.ts'

export const altitude = { day, clouds, night, mountains }
/** A relief map, and what it looks like from above by day and by night. */
export const globe = { chart, day: globeDay, lights }

/** The pictures of all themes with `onDemand`. The apps have to know them before they load such a theme. */
export const onDemand: { [id in ThemeId]?: Record<string, string> } = { globe, altitude }
