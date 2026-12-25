/** Milliseconds that nobody notices. */
const short = 12

let since = 0
/** Whoever waits stands in line, so that two long works never go on right after each other. */
let line = Promise.resolve()

/**
 * Lets everything else have its turn when the work has gone on for a while, such as a question from the app. Long work
 * calls this between its steps.
 */
export async function breathe(): Promise<void> {
  if (Date.now() - since < short) return
  line = line
    .then(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
    .then(() => {
      since = Date.now()
    })
  await line
}

/** Collects what a generator makes, without holding up anyone meanwhile. */
export async function collect<T>(steps: Iterable<T>): Promise<T[]> {
  const all: T[] = []
  for (const step of steps) {
    all.push(step)
    await breathe()
  }
  return all
}

/**
 * Works through a list, several at a time. More can join it in the meantime. It fails only when nothing is under way any
 * more, because whoever hears of that closes what the others still use, such as a mailbox.
 */
export async function sideBySide(list: (() => Promise<unknown>)[], workers: number): Promise<void> {
  const worker = async () => {
    for (let work = list.shift(); work; work = list.shift()) await work()
  }
  const ends = await Promise.allSettled(Array.from({ length: workers }, worker))
  for (const end of ends) if (end.status === 'rejected') throw end.reason
}
