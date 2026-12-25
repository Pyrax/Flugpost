import type { Article } from '../commands/articles.ts'

interface Wish {
  what: string
  ending: AbortController
  work: Promise<Article>
}
const wishes = new Map<string, Wish>()

/**
 * Rewrites one article for one person. Only their last wish counts, and whoever waits for an earlier one gets that.
 * The same wish once more waits for the same answer. Resolves with nothing when they want none any more.
 */
export async function onlyLast(
  key: string,
  what: string,
  rewrite: (signal: AbortSignal) => Promise<Article>,
): Promise<Article | undefined> {
  const before = wishes.get(key)
  if (before?.what === what) return waitFor(key, before)
  const ending = new AbortController()
  const wish = { what, ending, work: rewrite(ending.signal) }
  wishes.set(key, wish)
  before?.ending.abort()
  return waitFor(key, wish)
}

async function waitFor(key: string, wish: Wish): Promise<Article | undefined> {
  try {
    return await wish.work
  } catch (error) {
    if (!wish.ending.signal.aborted) throw error
    const last = wishes.get(key)
    return last && waitFor(key, last)
  } finally {
    if (wishes.get(key) === wish) wishes.delete(key)
  }
}

export function stopWish(key: string): void {
  const wish = wishes.get(key)
  wishes.delete(key)
  wish?.ending.abort()
}
