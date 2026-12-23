import type { ThemeId } from '@flugpost/themes'
import type { ThemeModule } from './types.ts'

const loaders: Record<ThemeId, () => Promise<{ theme: ThemeModule }>> = {
  altitude: () => import('./altitude/index.tsx'),
  'night-market': () => import('./night-market/index.tsx'),
  airship: () => import('./airship/index.tsx'),
  station: () => import('./station/index.tsx'),
  archive: () => import('./archive/index.tsx'),
}

const loading = new Map<ThemeId, Promise<ThemeModule>>()
const loaded = new Map<ThemeId, ThemeModule>()

export function loadTheme(id: ThemeId): Promise<ThemeModule> {
  const known =
    loading.get(id) ??
    loaders[id]().then(({ theme }) => {
      loaded.set(id, theme)
      return theme
    })
  loading.set(id, known)
  return known
}
export const loadedTheme = (id: ThemeId) => loaded.get(id)

