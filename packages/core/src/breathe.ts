/** Milliseconds that nobody notices. */
const short = 12

let since = 0

/**
 * Lets everything else have its turn when the work has gone on for a while, such as a question from the app. Long work
 * calls this between its steps.
 */
export async function breathe(): Promise<void> {
  if (Date.now() - since < short) return
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
  since = Date.now()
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
