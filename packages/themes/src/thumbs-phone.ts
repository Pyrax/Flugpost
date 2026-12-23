import airshipDark from '../pictures/thumbs-phone/airship-dark.webp'
import airshipLight from '../pictures/thumbs-phone/airship-light.webp'
import altitudeDark from '../pictures/thumbs-phone/altitude-dark.webp'
import altitudeLight from '../pictures/thumbs-phone/altitude-light.webp'
import archiveDark from '../pictures/thumbs-phone/archive-dark.webp'
import archiveLight from '../pictures/thumbs-phone/archive-light.webp'
import nightMarketDark from '../pictures/thumbs-phone/night-market-dark.webp'
import nightMarketLight from '../pictures/thumbs-phone/night-market-light.webp'
import stationDark from '../pictures/thumbs-phone/station-dark.webp'
import stationLight from '../pictures/thumbs-phone/station-light.webp'
import type { Mode, ThemeId } from './index.ts'

/** The same small pictures for the phone app, whose screens look different. */
export const thumbs: Record<ThemeId, Record<Mode, string>> = {
  altitude: { light: altitudeLight, dark: altitudeDark },
  'night-market': { light: nightMarketLight, dark: nightMarketDark },
  airship: { light: airshipLight, dark: airshipDark },
  station: { light: stationLight, dark: stationDark },
  archive: { light: archiveLight, dark: archiveDark },
}
