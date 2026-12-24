import { Suspense } from 'react'
import { type Load, part } from '../app/parts.tsx'

const withMouse = matchMedia('(any-hover: hover)')

/** What nobody misses until it is there, and nobody needs who points with a finger. */
function forMouse(load: Load<object>) {
  const Part = part(load)
  return () =>
    withMouse.matches && (
      <Suspense>
        <Part />
      </Suspense>
    )
}
export const Pointed = forMouse(() => import('./index.ts').then((m) => m.Pointed))
export const PointedFeed = forMouse(() => import('./index.ts').then((m) => m.PointedFeed))
export const AtWindow = forMouse(() => import('./index.ts').then((m) => m.AtWindow))
