import { t } from '@flugpost/app/language'
import { Component, lazy, type ReactNode } from 'react'
import { Problem } from '../ui/index.tsx'

const parts: (() => Promise<unknown>)[] = []

const part: typeof lazy = (load) => {
  parts.push(load)
  return lazy(load)
}

/** Views that are loaded after the start, so that the first page appears sooner. */
export const Summaries = part(() =>
  import('../views/Summaries.tsx').then((m) => ({ default: m.Summaries })),
)
export const Feeds = part(() => import('../views/Feeds.tsx').then((m) => ({ default: m.Feeds })))
export const SettingsView = part(() =>
  import('../views/settings/index.tsx').then((m) => ({ default: m.SettingsView })),
)
export const Shortcuts = part(() =>
  import('../views/settings/More.tsx').then((m) => ({ default: m.Shortcuts })),
)
export const RuleAboutArticle = part(() =>
  import('../views/settings/Rules.tsx').then((m) => ({ default: m.RuleAboutArticle })),
)
export const Welcome = lazy(() =>
  import('../views/Welcome.tsx').then((m) => ({ default: m.Welcome })),
)

/** With all parts here, an open window keeps working without a connection and after an update of the server. */
export const loadParts = () => Promise.allSettled(parts.map((load) => load()))

const reloaded = 'flugpost:reloaded'

/** Keeps the rest of the app when one part of it fails. Another `place` gets a new chance. */
export class Careful extends Component<
  { place: string; children: ReactNode },
  { error?: Error; place: string }
> {
  override state: { error?: Error; place: string } = { place: this.props.place }

  static getDerivedStateFromError = (error: Error) => ({ error })
  static getDerivedStateFromProps = (
    { place }: { place: string },
    state: { error?: Error; place: string },
  ) => (place === state.place ? null : { place, error: undefined })

  override componentDidCatch(error: Error) {
    // After an update, the server no longer has the files that an old window asks for.
    const isRecent = Date.now() - Number(sessionStorage.getItem(reloaded)) < 60_000
    if (!isMissing(error) || !navigator.onLine || isRecent) return
    sessionStorage.setItem(reloaded, String(Date.now()))
    location.reload()
  }

  override render() {
    const { error } = this.state
    if (!error) return this.props.children
    const shown = isMissing(error)
      ? new Error(
          t(
            navigator.onLine
              ? 'A part of the app is missing on the server.'
              : 'This page is not on this device yet, and there is no connection.',
          ),
        )
      : error
    return (
      <div className="page grid place-items-center">
        <div className="panel page-panel">
          <Problem error={shown} retry={() => location.reload()} />
        </div>
      </div>
    )
  }
}

/** Every browser has its own words for a part that could not be loaded. */
const isMissing = ({ message }: Error) =>
  /dynamically imported module|importing a module|module script|preload css/i.test(message)
