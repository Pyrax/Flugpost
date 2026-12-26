import { store } from '@flugpost/app/store'
import { forgetUnsent, valuesIn } from '../../app/kept.ts'
import { hasOwn } from '../browser/choice.ts'

/** What this browser keeps of the demo between two visits. */
export interface Kept {
  /** Which invented news it was filled with. */
  content: string
  /** How many steps its tables are made of. */
  schema: number
  /** What the ages of all news count from. */
  started: number
  /** When this was saved. */
  saved: number
  piece: Uint8Array<ArrayBuffer>
}

const values = valuesIn('flugpost-demo')
const key = 'demo'

/** A browser can refuse to keep anything, for example in a private window. */
export const isKept = store(true)

export const readKept = (): Promise<Kept | undefined> =>
  values<Kept | undefined>('readonly', (values) => values.get(key)).catch(() => undefined)

/** What a tab tells the others: that the person uses it now, that it has saved something, or that all is reset. */
type News = 'mine' | 'saved' | 'over'
/** Some browsers that keep nothing do not let tabs talk, either. */
function openChannel(): BroadcastChannel | undefined {
  try {
    return new BroadcastChannel('flugpost-demo')
  } catch {
    return undefined
  }
}
const others = openChannel()
const tell = (news: News) => others?.postMessage(news)

let isOver = false

/**
 * Gives a function that saves the demo a moment later if something `isNew`. Several tabs do not get in each other's
 * way, because only the one that was looked at last saves, and the others follow: `renew` takes over what was saved, or
 * says that it cannot. Then the tabs run different versions, and this one is loaded again to go on with what there is.
 * `known` is when the demo was saved that this tab began with.
 */
export function keeper(
  known: number | undefined,
  { isNew, take, renew }: { isNew(): boolean; take(): Kept; renew(kept: Kept): boolean },
): () => void {
  let isMine = false
  let isSaving = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const saveSoon = () => {
    if (isMine && isNew()) timer ??= setTimeout(save, 300)
  }
  const claim = () => {
    if (!isMine) tell('mine')
    isMine = true
    saveSoon()
  }
  const save = async () => {
    clearTimeout(timer)
    timer = undefined
    if (isOver) return
    isSaving = true
    const kept = take()
    known = kept.saved
    const isSaved = await values('readwrite', (values) => values.put(kept, key)).then(
      () => true,
      () => false,
    )
    isSaving = false
    isKept.set(isSaved)
    if (isSaved) tell('saved')
  }
  const follow = async () => {
    const kept = await readKept()
    // What was changed here in the meantime is newer.
    if (!kept || kept.saved === known || timer || isSaving || isOver) return
    known = kept.saved
    if (!renew(kept)) location.reload()
  }
  // Whoever closes the page right after a change does not wait.
  const hurry = () => void (timer && save())
  addEventListener('pagehide', hurry)
  const look = () => (document.hidden ? hurry() : claim())
  document.addEventListener('visibilitychange', look)
  // The way back can lead to a page that has slept since then.
  addEventListener('pageshow', ({ persisted }) => persisted && follow())
  // Two windows can stand beside each other.
  for (const use of ['pointerdown', 'keydown']) addEventListener(use, claim, { capture: true })
  others?.addEventListener('message', ({ data }: MessageEvent<News>) => {
    if (data === 'saved') return follow()
    if (data === 'mine') {
      isMine = false
      return hurry()
    }
    isOver = true
    location.reload()
  })
  // The first write tells whether this browser keeps anything. It also takes longer than a page has that is closed.
  values('readwrite', (values) => values.put(true, 'opened')).catch(() => isKept.set(false))
  // Another tab may have saved something while this one started.
  void follow().then(look)
  return saveSoon
}

/**
 * Forgets everything that was changed in the demo. The address is shared with other pages, whose data stays. Someone who
 * also has a Flugpost of their own here keeps what both use, such as the size of the lists.
 */
export async function startOver(): Promise<void> {
  isOver = true
  await values('readwrite', (values) => values.clear()).catch(() => {})
  if (!hasOwn()) {
    await forgetUnsent().catch(() => {})
    for (const name of Object.keys(localStorage))
      if (name.startsWith('flugpost:')) localStorage.removeItem(name)
  }
  tell('over')
  history.replaceState(null, '', location.pathname)
  location.reload()
}
