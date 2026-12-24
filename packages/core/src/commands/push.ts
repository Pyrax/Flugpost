import { z } from 'zod'
import { bring } from '../bring.ts'
import { command } from '../context.ts'
import { joinPush, leavePush, phonePush } from '../phone-push.ts'
import { addReceiver, removeReceivers } from '../push.ts'
import { timeZoneSchema } from '../settings.ts'

const subscription = z.object({
  endpoint: z.url({ protocol: /^https$/ }),
  keys: z.object({ p256dh: z.string(), auth: z.string() }),
  timeZone: timeZoneSchema.optional().describe('Where a phone is, for its quiet hours'),
})

/** The first two are for a server, and the others for a phone that syncs with one. */
export const pushCommands = {
  'push.add': command({
    summary: 'Let this browser or phone receive push notifications',
    effect: 'write',
    access: 'person',
    input: subscription,
    run: addReceiver,
  }),
  'push.remove': command({
    summary: 'Stop push notifications in this browser or phone',
    effect: 'write',
    access: 'person',
    input: z.object({ endpoint: z.string() }),
    run: (context, { endpoint }) =>
      removeReceivers(context, (receiver) => receiver.endpoint === endpoint),
  }),
  'push.state': command({
    summary: 'Whether the server of this phone tells it about news while the app is closed',
    effect: 'read',
    access: 'person',
    input: z.object({}),
    run: phonePush,
  }),
  'push.join': command({
    summary: 'Let the server of this phone tell it about news while the app is closed',
    effect: 'write',
    access: 'person',
    input: z.object({}),
    run: joinPush,
  }),
  'push.leave': command({
    summary: 'Stop messages from the server of this phone',
    effect: 'write',
    access: 'person',
    input: z.object({}),
    run: leavePush,
  }),
  'push.bring': command({
    summary: 'Fetch what a message of the server is about',
    effect: 'write',
    access: 'person',
    input: z.object({
      feedId: z.string().optional(),
      articleId: z.string().optional(),
      summaryId: z.string().optional(),
    }),
    run: bring,
  }),
}
