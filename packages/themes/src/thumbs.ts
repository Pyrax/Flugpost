import airshipDark from '../pictures/thumbs/airship-dark.webp'
import airshipLight from '../pictures/thumbs/airship-light.webp'
import altitudeDark from '../pictures/thumbs/altitude-dark.webp'
import altitudeLight from '../pictures/thumbs/altitude-light.webp'
import archiveDark from '../pictures/thumbs/archive-dark.webp'
import archiveLight from '../pictures/thumbs/archive-light.webp'
import nightMarketDark from '../pictures/thumbs/night-market-dark.webp'
import nightMarketLight from '../pictures/thumbs/night-market-light.webp'
import stationDark from '../pictures/thumbs/station-dark.webp'
import stationLight from '../pictures/thumbs/station-light.webp'
import type { Mode, ThemeId } from './index.ts'

/** A small picture of each theme for the settings and the welcome screen. */
export const thumbs: Record<ThemeId, Record<Mode, string>> = {
  altitude: { light: altitudeLight, dark: altitudeDark },
  'night-market': { light: nightMarketLight, dark: nightMarketDark },
  airship: { light: airshipLight, dark: airshipDark },
  station: { light: stationLight, dark: stationDark },
  archive: { light: archiveLight, dark: archiveDark },
}
