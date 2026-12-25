import {
  type DeviceAi,
  type DeviceState,
  type Host,
  type Notice,
  type PushAddress,
  UserError,
} from '@flugpost/core'
import { invoke } from '@tauri-apps/api/core'

/** Asks the phone for something, see Phone.kt and Phone.swift in apps/desktop. This works in the window and in the worker of the engine. */
export async function ask<T>(name: string, values: Record<string, unknown> = {}): Promise<T> {
  try {
    return await invoke<T>(`plugin:phone|${name}`, values)
  } catch (problem) {
    const { message } = Object(problem) as { message?: string }
    throw new UserError(message ?? String(problem))
  }
}

/** What a notice is about. Another outlet may tell the same story, and the server may have told about that one. */
export const aboutOf = ({ articleId, summaryId, others }: Partial<Notice>): string[] =>
  [articleId, summaryId, ...(others?.split(' ') ?? [])].filter((id) => id != null)

/** What Notes.kt shows. */
export const noteOf = (
  { id = 'test', title, body, kind, ...rest }: Pick<Notice, 'title' | 'body'> & Partial<Notice>,
  path = '',
) => ({ id, title, body, path, alert: kind === 'alert', about: aboutOf(rest) })

/** Files in a folder that the person chose. Its "folder" is an address that only the phone knows. */
export const files: Host['files'] = {
  read: async (folder, path) =>
    (await ask<string | null>('read_file', { folder, path })) ?? undefined,
  write: (folder, path, content) => ask('write_file', { folder, path, content }),
  list: () => Promise.reject(new UserError('This device cannot sync with a folder.')),
}

/** Messages of the server while the app is closed, see Push.kt in apps/desktop. */
export const push: Host['push'] = {
  start: (key) => ask('push_on', { key }),
  current: async () => (await ask<PushAddress | null>('push_state')) ?? undefined,
  stop: () => ask('push_off'),
}

/** A phone may say nothing at all, for example while its AI gets an update. The engine never waits for that. */
const silent = (patience: number) =>
  new Promise<DeviceState>((done) =>
    setTimeout(() => done({ state: 'later', isAwake: true }), patience),
  )

export const isAndroid = /Android/.test(navigator.userAgent)

/** The AI that the phone brings along, see Ai.kt and Ai.swift in apps/desktop. */
export const deviceAi: DeviceAi = {
  provider: isAndroid ? 'gemini-nano' : 'apple-intelligence',
  look: () => Promise.race([ask<DeviceState>('ai_look'), silent(10_000)]),
  load: () => ask('ai_load'),
  stayAwake: (on) =>
    ask<void>('stay_awake', { on }).catch((error) => console.error('Flugpost:', error)),
  ask: (question) => ask('ai_ask', question),
}
