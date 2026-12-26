import day from '../pictures/altitude/day.avif'
import clouds from '../pictures/altitude/day-near.avif'
import night from '../pictures/altitude/night.avif'
import mountains from '../pictures/altitude/night-near.avif'
import type { ThemeId } from './index.ts'

export const altitude = { day, clouds, night, mountains }

/** The pictures of all themes with `onDemand`. The apps have to know them before they load such a theme. */
export const onDemand: { [id in ThemeId]?: Record<string, string> } = { altitude }
