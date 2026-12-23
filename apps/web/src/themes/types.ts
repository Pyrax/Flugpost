import type { HomeModel } from '@flugpost/app/home'
import type { ComponentType, ReactNode } from 'react'
import type { Route } from '../app/router.ts'
import type { Hero } from '../reading/Reader.tsx'

/** What a theme brings beyond its colors: a place, a front page and a way to show a photo. */
export interface ThemeModule {
  /** Lies behind everything. It knows the view, so it can step back while someone reads. */
  Scene: ComponentType<{ view: Route['view']; reading: boolean }>
  Home: ComponentType<{ home: HomeModel }>
  Hero: Hero
  /** Shown in the place of the article while none is open. */
  Blank?: ComponentType<{ children: ReactNode }>
}
