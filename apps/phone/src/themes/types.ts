import type { HomeModel, places } from '@flugpost/app/home'
import type { Article, ArticleRow } from '@flugpost/core'
import type { ComponentType } from 'react'

export type Take = ReturnType<typeof places>['take']

/** The stories of a front page by their place, such as "lead" or "cards". */
export type Picks = Record<string, ArticleRow[]>

/** What a theme adds to the shared screens. Everything else follows from its colors and fonts. */
export interface PhoneTheme {
  /** The picture behind Home. It stays in place while the page moves. */
  Scene: ComponentType
  /** The same picture behind the title of the other screens. */
  Band: ComponentType
  Brand: ComponentType
  /** Chooses stories for the front page, so that none appears twice. */
  pick(home: HomeModel, take: Take): Picks
  Front: ComponentType<{ home: HomeModel; picks: Picks }>
  /** The photo above an article reaches to the upper edge of the screen, with the bar on top of it. */
  isOnPicture?: boolean
  /** The photo above an article. */
  Hero: ComponentType<{ article: Article }>
}
