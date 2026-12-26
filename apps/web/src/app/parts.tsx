import { t } from '@flugpost/app/language'
import { Component, type ComponentType, type JSX, lazy, type ReactNode, useState } from 'react'
import { Problem } from '../ui/index.tsx'

export type Load<Props> = () => Promise<ComponentType<Props>>
const parts: (() => Promise<unknown>)[] = []

/** Once it is here it shows at once, which a lazy component of React never does the first time. */
export function part<Props extends object>(load: Load<Props>) {
  let ready: ComponentType<Props> | undefined
  let loading: Promise<{ default: ComponentType<Props> }> | undefined
  const get = () => {
    loading ??= load().then(
      (Part) => {
        ready = Part
        return { default: Part }
      },
      (error) => {
        // The next one who needs it tries again.
        loading = undefined
        throw error
      },
    )
    return loading
  }
  const Late = lazy(get)
  // biome-ignore lint/correctness/noComponentHookFactories: each part is made only once, when the app starts
  function Part(props: Props) {
    const [Now] = useState(() => ready ?? Late)
    return <Now {...(props as Props & JSX.IntrinsicAttributes)} />
  }
  parts.push(get)
  return Object.assign(Part, {
    isHere: () => ready !== undefined,
    prepare: () => (ready ? undefined : get()),
  })
}

/** Views that are loaded after the start, so that the first page appears sooner. */
export const Summaries = part(() => import('../views/Summaries.tsx').then((m) => m.Summaries))
export const Feeds = part(() => import('../views/Feeds.tsx').then((m) => m.Feeds))
export const FeedsPage = part(() => import('../views/Feeds.tsx').then((m) => m.FeedsPage))
export const FeedsTools = part(() => import('../views/FeedsTools.tsx').then((m) => m.FeedsTools))
export const FeedWindows = part(() => import('../views/FeedsTools.tsx').then((m) => m.FeedWindows))
export const FeedTools = part(() => import('../views/Feeds.tsx').then((m) => m.FeedTools))
export const StoppedFeed = part(() => import('../views/Leaving.tsx').then((m) => m.StoppedFeed))
export const FindFeed = part(() => import('../views/Leaving.tsx').then((m) => m.FindFeed))
export const LeftFeed = part(() => import('../views/Leaving.tsx').then((m) => m.LeftFeed))
export const FolderDialog = part(() => import('../views/Folder.tsx').then((m) => m.FolderDialog))
export const FolderTools = part(() => import('../views/Folder.tsx').then((m) => m.FolderTools))
export const Confirm = part(() => import('../views/Confirm.tsx').then((m) => m.Confirm))
export const SendTo = part(() => import('../reading/SendTo.tsx').then((m) => m.SendTo))
export const MailWindow = part(() => import('../views/Mail.tsx').then((m) => m.MailWindow))
export const SettingsView = part(() =>
  import('../views/settings/index.tsx').then((m) => m.SettingsView),
)
export const Shortcuts = part(() => import('../views/settings/More.tsx').then((m) => m.Shortcuts))
export const RuleAboutArticle = part(() =>
  import('../views/settings/Rules.tsx').then((m) => m.RuleAboutArticle),
)
export const LineComparison = part(() =>
  import('../reading/Comparison.tsx').then((m) => m.LineComparison),
)
export const TextComparison = part(() =>
  import('../reading/Comparison.tsx').then((m) => m.TextComparison),
)
export const Versions = part(() => import('../reading/Versions.tsx').then((m) => m.Versions))
export const Stopped = part(() => import('../views/Stopped.tsx').then((m) => m.Stopped))
export const Welcome = lazy(() =>
  import('../views/Welcome.tsx').then((m) => ({ default: m.Welcome })),
)

/** With all parts here, an open window keeps working without a connection and after an update of the server. */
export const loadParts = () => Promise.allSettled(parts.map((load) => load()))

const reloaded = 'flugpost:reloaded'

/** After an update, the server no longer has the files that an old window asks for. Tells whether the page loads again. */
export function renewPage(error: Error): boolean {
  const isRecent = Date.now() - Number(sessionStorage.getItem(reloaded)) < 60_000
  if (!isMissing(error) || !navigator.onLine || isRecent) return false
  sessionStorage.setItem(reloaded, String(Date.now()))
  location.reload()
  return true
}

interface Attempt {
  place: string
  error?: Error
}

/** Keeps the rest of the app when one part of it fails. Another `place` gets a new chance. */
export class Careful extends Component<{ place: string; children: ReactNode }, Attempt> {
  override state: Attempt = { place: this.props.place }

  static getDerivedStateFromError = (error: Error) => ({ error })
  static getDerivedStateFromProps = ({ place }: { place: string }, state: Attempt) =>
    place === state.place ? null : { place, error: undefined }

  override componentDidCatch(error: Error) {
    renewPage(error)
  }

  override render() {
    const { error } = this.state
    if (!error) return this.props.children
    const shown = isMissing(error)
      ? new Error(
          t(
            navigator.onLine
              ? 'The server did not send a part of the app.'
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
