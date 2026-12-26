import type { ThemeId } from '@flugpost/themes'
import { wait } from '../app/wait.ts'
import { openPictures } from './pictures.ts'
import type { ThemeModule } from './types.ts'

const loaders: Record<ThemeId, () => Promise<{ theme: ThemeModule }>> = {
  airship: () => import('./airship/index.tsx'),
  'night-market': () => import('./night-market/index.tsx'),
  station: () => import('./station/index.tsx'),
  archive: () => import('./archive/index.tsx'),
  globe: () => import('./globe/index.tsx'),
  altitude: () => import('./altitude/index.tsx'),
  circuit: () => import('./circuit/index.tsx'),
  'data-center': () => import('./data-center/index.tsx'),
}

const loading = new Map<ThemeId, Promise<ThemeModule>>()
const loaded = new Map<ThemeId, ThemeModule>()

export function loadTheme(id: ThemeId): Promise<ThemeModule> {
  const known =
    loading.get(id) ??
    loaders[id]().then(async ({ theme }) => {
      await Promise.all([letters(), openPictures(id)])
      loaded.set(id, theme)
      return theme
    })
  loading.set(id, known)
  // Without a connection it fails, and the next try loads it again.
  known.catch(() => loading.delete(id))
  return known
}

/** The letters come with their theme, so that no text changes its shape in front of someone. Slow ones come later. */
const letters = () =>
  Promise.race([
    Promise.allSettled(
      [...document.fonts]
        .filter(
          ({ unicodeRange, status }) => status === 'unloaded' && /^U\+0+-/i.test(unicodeRange),
        )
        .map((font) => font.load()),
    ),
    wait(500),
  ])
export const loadedTheme = (id: ThemeId) => loaded.get(id)
