import { z } from 'zod'
import { webAddress } from '../address.ts'
import { command, UserError } from '../context.ts'
import {
  finishDrive,
  keyFor,
  type Place,
  receive,
  startDrive,
  syncNow,
  syncState,
  writePlace,
} from '../places.ts'

const place = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('server'),
    url: webAddress,
    token: z.string().trim().min(10, 'Enter the device key from the server.'),
  }),
  z.object({ kind: z.literal('folder'), folder: z.string().trim().min(1, 'Choose a folder.') }),
  z.object({ kind: z.literal('webdav'), url: webAddress, user: z.string(), password: z.string() }),
])

export const syncCommands = {
  'sync.state': command({
    summary: 'Where this device syncs and when it last did',
    effect: 'read',
    input: z.object({}),
    run: async (context) => ({
      ...(await syncState(context)),
      can: {
        folder: Boolean(context.host.files) && context.host.kind === 'desktop',
        drive: Boolean(context.host.google),
      },
    }),
  }),
  'sync.now': command({
    summary: 'Sync this device now',
    effect: 'write',
    input: z.object({}),
    run: (context) => syncNow(context),
  }),
  'sync.connect': command({
    summary:
      'Choose where this device syncs: a Flugpost server, a folder or WebDAV storage such as Nextcloud',
    effect: 'write',
    access: 'person',
    input: place,
    async run(context, input) {
      // On a server the folder would be one that all its people share.
      if (input.kind === 'folder' && context.host.kind !== 'desktop')
        throw new UserError('Only the desktop app can sync with a folder.')
      const place =
        input.kind === 'server' ? { ...input, token: await keyFor(context, input) } : input
      await writePlace(context, place)
      const state = await syncNow(context)
      if (state.error) {
        await writePlace(context, null)
        throw new UserError(state.error)
      }
      return state
    },
  }),
  'sync.disconnect': command({
    summary: 'Stop syncing this device. Everything stays on it.',
    effect: 'write',
    access: 'person',
    input: z.object({}),
    run: (context) => writePlace(context, null),
  }),
  'sync.startDrive': command({
    summary: 'Begin to connect Google Drive. Returns a code to enter on a Google page.',
    effect: 'write',
    access: 'person',
    input: z.object({}),
    async run(context) {
      const {
        device_code: deviceCode,
        user_code: code,
        verification_url: url,
        interval = 5,
      } = await startDrive(context)
      if (!deviceCode || !code || !url)
        throw new UserError('Google did not answer as expected. Try again later.')
      return { deviceCode, code, url, interval }
    },
  }),
  'sync.finishDrive': command({
    summary: 'Ask whether the code was entered. Call it every few seconds.',
    effect: 'write',
    access: 'person',
    input: z.object({ deviceCode: z.string() }),
    async run(context, { deviceCode }) {
      const { refresh_token: refreshToken, error } = await finishDrive(context, deviceCode)
      if (error === 'authorization_pending' || error === 'slow_down') return { done: false }
      if (!refreshToken) throw new UserError('Google Drive was not connected. Start again.')
      await writePlace(context, { kind: 'drive', refreshToken } satisfies Place)
      await syncNow(context)
      return { done: true }
    },
  }),
  'sync.exchange': command({
    summary: 'Give a snapshot and get the merged one back. Used by other Flugpost apps.',
    effect: 'write',
    access: 'person',
    input: z.object({ data: z.unknown() }),
    run: (context, { data }) => receive(context, data),
  }),
}
