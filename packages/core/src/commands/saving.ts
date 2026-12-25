import { z } from 'zod'
import { noted } from '../content/note.ts'
import { command, UserError } from '../context.ts'
import { folderError } from '../deliver.ts'
import { noteValues, rewritten } from '../notes.ts'
import { filesSince, namedItem } from '../saving.ts'
import { assertKnown } from './marking.ts'

/** A note that has changed elsewhere since someone began to write on `before`. What either of them added stays. */
function joinNotes(now: string, before: string, text: string): string {
  const lines = `\n${now}\n`
  const has = (part: string) => lines.includes(`\n${part}\n`)
  // Whoever goes on writing before the answer is there sends what they have saved once more.
  if (now === before || text.startsWith(now)) return text
  // The same text can come twice, such as from two tabs that send what waited for a connection.
  if (text.includes(before) && has(text)) return now
  if (before && now.startsWith(before)) return (text + now.slice(before.length)).trim()
  if (before && has(before)) return lines.replace(`\n${before}\n`, () => `\n${text}\n`).trim()
  const added = text.startsWith(before) ? text.slice(before.length).trim() : text
  return has(added) ? now : `${now}\n\n${added}`.trim()
}

/** Of a note that one person writes in one place. */
const mostLetters = 20_000

const note = command({
  summary:
    'Write a note on an article, as Markdown. Notes are saved with the article. An empty text removes the note. Returns the note as it is now.',
  effect: 'write',
  input: z.object({
    id: z.string(),
    text: z.string().max(200_000).describe('At most 20,000 characters'),
    before: z
      .string()
      .optional()
      .describe('The note that the text was written on. When it is another one by now, both stay.'),
  }),
  async run({ db, userId, now, emit }, { id, before, ...input }) {
    const { note } = await assertKnown({ db, userId }, id)
    const time = now()
    const written = input.text.trim()
    // One that two devices wrote on can be longer, and whoever tidies it up need not do all of it at once.
    if (written.length > Math.max(mostLetters, note.text.length))
      throw new UserError('This is too long. At most 20,000 characters fit.')
    const text = before === undefined ? written : joinNotes(note.text, before.trim(), written)
    await db.run(
      `INSERT INTO marks (user_id, article_id, note, note_changed_at, note_past, saved_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0)
        ON CONFLICT (user_id, article_id) DO UPDATE SET note = excluded.note, saved_at = excluded.saved_at,
        muted = CASE WHEN excluded.note IS NULL THEN muted ELSE 0 END, note_changed_at = excluded.note_changed_at,
        note_past = excluded.note_past`,
      [userId, id, ...noteValues(rewritten(note, text, time)), time],
    )
    emit({ type: 'changed', topics: ['articles'], userId, marks: { ids: [id], ...noted(text) } })
    return { text }
  },
})

const get = command({
  summary:
    'Get an article or a summary as a Markdown file with title, source, author, date and tags at the top. When AI has rewritten the text of an article, "version" chooses between both, with the title that belongs to it.',
  effect: 'read',
  input: z.object({
    articleId: z.string().optional(),
    summaryId: z.string().optional(),
    version: z.enum(['ai', 'original']).optional(),
  }),
  run: async (context, input) => (await namedItem(context, input)).file,
})

const changes = command({
  summary:
    'Get every bookmark, note and summary saved after a point in time as Markdown files, for a script or another app',
  effect: 'read',
  input: z.object({
    since: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe('Milliseconds. Pass the "until" of the last answer to continue.'),
    limit: z.number().int().min(1).max(200).default(50),
  }),
  run: (context, { since, limit }) => filesSince(context, since, limit),
})

const state = command({
  summary: 'Tell whether saving to the folder works',
  effect: 'read',
  input: z.object({}),
  run: async (context) => ({ folderError: await folderError(context) }),
})

export const savingCommands = {
  'articles.note': note,
  'markdown.get': get,
  'markdown.changes': changes,
  'markdown.state': state,
}
