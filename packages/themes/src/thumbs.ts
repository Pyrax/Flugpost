import airshipDark from '../pictures/thumbs/airship-dark.webp'
import airshipDarkPhone from '../pictures/thumbs/airship-dark-phone.webp'
import airshipLight from '../pictures/thumbs/airship-light.webp'
import airshipLightPhone from '../pictures/thumbs/airship-light-phone.webp'
import altitudeDark from '../pictures/thumbs/altitude-dark.webp'
import altitudeDarkPhone from '../pictures/thumbs/altitude-dark-phone.webp'
import altitudeLight from '../pictures/thumbs/altitude-light.webp'
import altitudeLightPhone from '../pictures/thumbs/altitude-light-phone.webp'
import archiveDark from '../pictures/thumbs/archive-dark.webp'
import archiveDarkPhone from '../pictures/thumbs/archive-dark-phone.webp'
import archiveLight from '../pictures/thumbs/archive-light.webp'
import archiveLightPhone from '../pictures/thumbs/archive-light-phone.webp'
import circuitDark from '../pictures/thumbs/circuit-dark.webp'
import circuitDarkPhone from '../pictures/thumbs/circuit-dark-phone.webp'
import circuitLight from '../pictures/thumbs/circuit-light.webp'
import circuitLightPhone from '../pictures/thumbs/circuit-light-phone.webp'
import dataCenterDark from '../pictures/thumbs/data-center-dark.webp'
import dataCenterDarkPhone from '../pictures/thumbs/data-center-dark-phone.webp'
import dataCenterLight from '../pictures/thumbs/data-center-light.webp'
import dataCenterLightPhone from '../pictures/thumbs/data-center-light-phone.webp'
import globeDark from '../pictures/thumbs/globe-dark.webp'
import globeDarkPhone from '../pictures/thumbs/globe-dark-phone.webp'
import globeLight from '../pictures/thumbs/globe-light.webp'
import globeLightPhone from '../pictures/thumbs/globe-light-phone.webp'
import nightMarketDark from '../pictures/thumbs/night-market-dark.webp'
import nightMarketDarkPhone from '../pictures/thumbs/night-market-dark-phone.webp'
import nightMarketLight from '../pictures/thumbs/night-market-light.webp'
import nightMarketLightPhone from '../pictures/thumbs/night-market-light-phone.webp'
import stationDark from '../pictures/thumbs/station-dark.webp'
import stationDarkPhone from '../pictures/thumbs/station-dark-phone.webp'
import stationLight from '../pictures/thumbs/station-light.webp'
import stationLightPhone from '../pictures/thumbs/station-light-phone.webp'
import type { Mode, ThemeId } from './index.ts'

/** How Home looks in a wide window and on a phone. */
interface Thumb {
  wide: string
  phone: string
}

/** A small picture of each theme for the settings and the welcome screen. */
export const thumbs: Record<ThemeId, Record<Mode, Thumb>> = {
  altitude: {
    light: { wide: altitudeLight, phone: altitudeLightPhone },
    dark: { wide: altitudeDark, phone: altitudeDarkPhone },
  },
  'night-market': {
    light: { wide: nightMarketLight, phone: nightMarketLightPhone },
    dark: { wide: nightMarketDark, phone: nightMarketDarkPhone },
  },
  airship: {
    light: { wide: airshipLight, phone: airshipLightPhone },
    dark: { wide: airshipDark, phone: airshipDarkPhone },
  },
  station: {
    light: { wide: stationLight, phone: stationLightPhone },
    dark: { wide: stationDark, phone: stationDarkPhone },
  },
  archive: {
    light: { wide: archiveLight, phone: archiveLightPhone },
    dark: { wide: archiveDark, phone: archiveDarkPhone },
  },
  circuit: {
    light: { wide: circuitLight, phone: circuitLightPhone },
    dark: { wide: circuitDark, phone: circuitDarkPhone },
  },
  'data-center': {
    light: { wide: dataCenterLight, phone: dataCenterLightPhone },
    dark: { wide: dataCenterDark, phone: dataCenterDarkPhone },
  },
  globe: {
    light: { wide: globeLight, phone: globeLightPhone },
    dark: { wide: globeDark, phone: globeDarkPhone },
  },
}
