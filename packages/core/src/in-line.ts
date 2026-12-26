import type { Db } from './db.ts'

/** No website gets questions faster than from somebody who clicks through its articles. */
const pause = 1_000
/** What has failed would most likely fail again. */
const rest = 86_400_000
/** A copy of everything asks for more than anybody can load. */
const most = 2_000

interface Line {
  wishes: Map<string, () => Promise<unknown>>
  /** When something was loaded, or could not be. */
  tried: Map<string, number>
  isBusy: boolean
}

const lines = new WeakMap<Db, Line>()

/**
 * Loads something from the web while nobody waits for it, one thing after the other for all people of a server. The last
 * wish comes first: a program may have asked for hundreds before a person opens one article.
 */
export function loadInLine(db: Db, id: string, load: () => Promise<unknown>): void {
  const line = lines.get(db) ?? { wishes: new Map(), tried: new Map(), isBusy: false }
  lines.set(db, line)
  const { wishes, tried } = line
  if (Date.now() - (tried.get(id) ?? 0) < rest) return
  wishes.delete(id)
  wishes.set(id, load)
  const [oldest = ''] = wishes.keys()
  if (wishes.size > most) wishes.delete(oldest)
  if (!line.isBusy) void work(line)
}

async function work(line: Line): Promise<void> {
  const { wishes, tried } = line
  line.isBusy = true
  for (let next = [...wishes].at(-1); next; next = [...wishes].at(-1)) {
    const [id, load] = next
    wishes.delete(id)
    if (tried.size > most) tried.clear()
    tried.set(id, Date.now())
    // What is here stays as it is.
    await load().catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, pause))
  }
  line.isBusy = false
}
