import { z } from 'zod'
import { command } from '../context.ts'
import { folderError } from '../deliver.ts'
import { filesSince, namedItem } from '../saving.ts'
import { assertKnown } from './articles.ts'

const note = command({
  summary:
    'Write a note on an article, as Markdown. Notes are saved with the article. An empty text removes the note.',
  effect: 'write',
  input: z.object({ id: z.string(), text: z.string().max(20_000) }),
  async run({ db, userId, now, emit }, { id, text }) {
    await assertKnown({ db, userId }, id)
    const time = now()
    await db.run(
      `INSERT INTO marks (user_id, article_id, note, saved_at, note_changed_at, updated_at) VALUES (?, ?, ?, ?, ?, 0)
        ON CONFLICT (user_id, article_id) DO UPDATE SET note = excluded.note, saved_at = excluded.saved_at,
        muted = CASE WHEN excluded.note IS NULL THEN muted ELSE 0 END, note_changed_at = excluded.note_changed_at`,
      [userId, id, text.trim() || null, time, time],
    )
    const marks = { ids: [id], note: Boolean(text.trim()) }
    emit({ type: 'changed', topics: ['articles'], userId, marks })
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
