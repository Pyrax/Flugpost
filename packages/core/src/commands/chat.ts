import { z } from 'zod'
import { type Chat, confirm, readChat, send, stopAnswer, undo } from '../ai/chat.ts'
import { type Command, command, UserError } from '../context.ts'
import { first } from '../db.ts'

/** The chat uses the full list of commands, which contains the chat itself. The engine passes it in. */
export const chatCommandsOf = (registry: () => Record<string, Command>) => ({
  'chat.list': command({
    summary: 'List the chats with the assistant',
    effect: 'read',
    access: 'person',
    input: z.object({}),
    // All of them, because the list is the only way to open an old one or to delete it.
    run: ({ db, userId }) =>
      db.all<Chat>(
        `SELECT id, title, article_id AS articleId, updated_at AS updatedAt FROM chats WHERE user_id = ? ORDER BY updated_at DESC`,
        [userId],
      ),
  }),
  'chat.get': command({
    summary: 'Read one chat',
    effect: 'read',
    access: 'person',
    input: z.object({ id: z.string() }),
    async run(context, { id }) {
      const chat = await first<Chat>(
        context.db,
        'SELECT id, title, article_id AS articleId, updated_at AS updatedAt FROM chats WHERE id = ? AND user_id = ?',
        [id, context.userId],
      )
      if (!chat) throw new UserError('This chat no longer exists.', 404)
      return { ...chat, ...(await readChat(context, registry(), id)) }
    },
  }),
  'chat.send': command({
    summary:
      'Write to the assistant. Returns when the answer is complete. Parts of it arrive as events before.',
    effect: 'write',
    access: 'person',
    input: z.object({
      chatId: z.string().optional().describe('Leave out to start a new chat'),
      text: z.string().trim().min(1, 'Write something first.').max(20_000),
      articleId: z.string().optional().describe('The article the chat is about'),
    }),
    run: (context, input) => send(context, registry(), input),
  }),
  'chat.stop': command({
    summary: 'Stop the answer that the assistant is writing. What is there of it stays.',
    effect: 'write',
    access: 'person',
    input: z.object({ chatId: z.string() }),
    run: async (context, { chatId }) => stopAnswer(context, chatId),
  }),
  'chat.confirm': command({
    summary: 'Allow the commands the assistant is waiting for. All others are refused.',
    effect: 'write',
    access: 'person',
    input: z.object({ chatId: z.string(), callIds: z.array(z.string()) }),
    run: (context, { chatId, callIds }) => confirm(context, registry(), chatId, callIds),
  }),
  'chat.undo': command({
    summary: 'Take back what the assistant did in some steps of a chat',
    effect: 'write',
    access: 'person',
    input: z.object({
      chatId: z.string(),
      steps: z.array(z.string()).describe('What "undo" says in these steps'),
    }),
    run: (context, { chatId, steps }) => undo(context, registry(), chatId, steps),
  }),
  'chat.remove': command({
    summary: 'Delete a chat',
    effect: 'danger',
    access: 'person',
    input: z.object({ id: z.string() }),
    async run(context, { id }) {
      const { db, userId, changed } = context
      stopAnswer(context, id)
      await db.batch([
        {
          sql: 'DELETE FROM chat_messages WHERE chat_id IN (SELECT id FROM chats WHERE id = ? AND user_id = ?)',
          params: [id, userId],
        },
        { sql: 'DELETE FROM chats WHERE id = ? AND user_id = ?', params: [id, userId] },
      ])
      changed('chats')
    },
  }),
})
