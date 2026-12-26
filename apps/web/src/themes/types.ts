import type { HomeModel } from '@flugpost/app/home'
import type { ComponentType } from 'react'
import type { Route } from '../app/router.ts'
import type { Hero } from '../reading/open.tsx'

/** What a theme brings beyond its colors: a place, a front page and a way to show a photo. */
export interface ThemeModule {
  /** Lies behind everything. It knows the view, so it can step back while someone reads. */
  Scene: ComponentType<{ view: Route['view']; reading: boolean }>
  Home: ComponentType<{ home: HomeModel }>
  /** With the class "hero-wide" it begins behind the buttons of a wide window, see reader-bar.css. */
  Hero: Hero
}
