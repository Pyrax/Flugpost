import { z } from 'zod'
import { pasted, safest, webAddress } from '../address.ts'
import { cloudKinds } from '../clouds/types.ts'
import {
  connect,
  connectServer,
  finishCloud,
  startCloud,
  syncIfDue,
  syncNow,
} from '../connecting.ts'
import { command, UserError } from '../context.ts'
import { receive } from '../exchange.ts'
import { freeHere, lockHere } from '../locks.ts'
import { holdAlerts } from '../notices.ts'
import { leavePush } from '../phone-push.ts'
import { syncState, writePlace } from '../places.ts'

const place = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('server'),
    url: webAddress,
    token: z
      .string()
      .transform(pasted)
      .pipe(z.string().min(10, 'Enter the device key from the server.')),
  }),
  z.object({ kind: z.literal('folder'), folder: z.string().trim().min(1, 'Choose a folder.') }),
  z.object({
    kind: z.literal('webdav'),
    url: webAddress,
    // The keyboard of a phone adds a space that nobody sees.
    user: z.string().trim(),
    password: z.string().transform(pasted),
  }),
])

export const syncCommands = {
  'sync.state': command({
    summary:
      'Where this device syncs and when it last did. Without a "kind", no place is chosen yet. A Flugpost server needs none, because other devices sync with it.',
    effect: 'read',
    input: z.object({}),
    run: async (context) => ({
      ...(await syncState(context)),
      host: context.host.kind,
      can: {
        folder: Boolean(context.host.files) && context.host.kind === 'desktop',
        // A server is that place itself, and shows its own pages in a browser.
        server: context.host.kind !== 'server' && context.host.kind !== 'browser',
        drive: Boolean(context.host.clouds?.drive),
        dropbox: Boolean(context.host.clouds?.dropbox),
        onedrive: Boolean(context.host.clouds?.onedrive),
      },
    }),
  }),
  'sync.now': command({
    summary:
      'Sync this device now. Without a "kind" in the answer, no place to sync is chosen yet, so nothing happened.',
    effect: 'write',
    input: z.object({
      isAsked: z
        .boolean()
        .default(true)
        .describe('Whether a person waits for it. Then it also tries again what has just failed.'),
    }),
    async run(context, { isAsked }) {
      const round: Promise<unknown> = isAsked ? syncNow(context) : syncIfDue(context, 0)
      await holdAlerts(context, round)
      return syncState(context)
    },
  }),
  'sync.connect': command({
    summary:
      'Choose where this device syncs: a Flugpost server, a folder or WebDAV storage such as Nextcloud. Cloud storages have sync.startCloud.',
    effect: 'write',
    access: 'person',
    input: place,
    async run(context, input) {
      // On a server the folder would be one that all its people share.
      if (input.kind === 'folder' && context.host.kind !== 'desktop')
        throw new UserError('Only the desktop app can sync with a folder.')
      if (input.kind === 'folder') return connect(context, input)
      const place = { ...input, url: await safest(context.http, input.url) }
      return place.kind === 'server' ? connectServer(context, place) : connect(context, place)
    },
  }),
  'sync.disconnect': command({
    summary: 'Stop syncing this device. Everything stays on it.',
    effect: 'write',
    access: 'person',
    input: z.object({}),
    async run(context) {
      await leavePush(context)
      return writePlace(context, null)
    },
  }),
  'sync.startCloud': command({
    summary:
      'Begin to connect a cloud storage. Returns a page to open, and the code to enter there. Without a code, the page shows one for sync.finishCloud.',
    effect: 'write',
    access: 'person',
    input: z.object({ kind: z.enum(cloudKinds) }),
    run: (context, { kind }) => startCloud(context, kind),
  }),
  'sync.finishCloud': command({
    summary:
      'Finish with the code from the page, or ask whether the person entered theirs. Then call it again after the interval, and after five seconds more each time it says slower. Call sync.now when it is done.',
    effect: 'write',
    access: 'person',
    input: z.object({
      kind: z.enum(cloudKinds),
      code: z.string().trim().min(1, 'Enter the code from the page.').optional(),
    }),
    run: async (context, { kind, code }) => ({ state: await finishCloud(context, kind, code) }),
  }),
  'sync.exchange': command({
    summary: 'Give a snapshot and get the merged one back. Used by other Flugpost apps.',
    effect: 'write',
    access: 'person',
    input: z.object({
      data: z.unknown(),
      seen: z
        .array(z.string())
        .optional()
        .describe(
          'Names of entries that the other app has seen. Then only the latest others come back.',
        ),
      kept: z
        .array(z.tuple([z.string(), z.number()]))
        .optional()
        .describe(
          'Saved articles whose text the other app has, with 2 for a whole one, 0 for a teaser and -1 for one that has to come again. Then only other texts come back, and `wanted` names those that are missing here.',
        ),
      texts: z
        .array(z.string())
        .optional()
        .describe('What the last answer named under `more`. Then only these texts come back.'),
      moment: z
        .string()
        .optional()
        .describe(
          'The `moment` of the last answer. If this server has forgotten it since, because someone restored a backup, the answer says `isRestored`. Then it needs everything again.',
        ),
    }),
    run: (context, { data, ...rest }) => receive(context, data, rest),
  }),
  'sync.lock': command({
    summary:
      'Ask whether the AI of an app may write titles and summaries by itself now, or say that it is done. The AI of other devices waits meanwhile. The turn ends five minutes after the last time that the app asked. Used by other Flugpost apps.',
    effect: 'write',
    access: 'person',
    input: z.object({
      device: z.string().min(1).max(60).describe('The name that the app gave itself.'),
      isDone: z.boolean().default(false),
    }),
    async run(context, { device, isDone }) {
      if (isDone) await freeHere(context, device)
      return { isMine: !isDone && (await lockHere(context, device)) }
    },
  }),
}
