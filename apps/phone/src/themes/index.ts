import type { ThemeId } from '@flugpost/themes'
import { look } from '../look.ts'
import { airship } from './airship.tsx'
import { altitude } from './altitude.tsx'
import { archive } from './archive.tsx'
import { nightMarket } from './night-market.tsx'
import { station } from './station.tsx'
import type { PhoneTheme } from './types.ts'

const all: Record<ThemeId, PhoneTheme> = {
  altitude,
  'night-market': nightMarket,
  airship,
  station,
  archive,
}

export const useTheme = (): PhoneTheme => all[look.use().theme]
