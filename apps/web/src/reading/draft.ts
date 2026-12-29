import type { Client, Input } from '@flugpost/core'

type Note = Input<'articles.note'>
const key = 'flugpost:note'

/**
 * Keeps the note that someone is writing until it is saved. A computer that shuts down, or the Dock of a Mac, ends the
 * app at once and does not let it save anything.
 */
export const keepDraft = (note: Note) => localStorage.setItem(key, JSON.stringify(note))

/** Forgets it. What someone wrote after the given note stays. */
export function dropDraft(note?: Note): void {
  if (!note || localStorage.getItem(key) === JSON.stringify(note)) localStorage.removeItem(key)
}

/** Saves what the app had no time for when it ended. */
export async function saveDraft(client: Client): Promise<void> {
  const kept = localStorage.getItem(key)
  if (!kept) return
  const note: Note = JSON.parse(kept)
  await client.call('articles.note', note)
  dropDraft(note)
}
