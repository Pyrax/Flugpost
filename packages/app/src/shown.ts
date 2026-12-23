import type { Route } from './route.ts'
import { store } from './store.ts'

/** The articles on the screen in their order, so the reader and the keyboard know what comes next. */
export const shown = store<{ list: Route; ids: string[] }>({ list: { view: 'home' }, ids: [] })
