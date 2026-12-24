import { type Host, UserError } from '@flugpost/core'
import { invoke } from '@tauri-apps/api/core'

/** Asks Android for something, see Phone.kt in apps/desktop. This works in the window and in the worker of the engine. */
export async function ask<T>(name: string, values: Record<string, unknown> = {}): Promise<T> {
  try {
    return await invoke<T>(`plugin:phone|${name}`, values)
  } catch (problem) {
    const { message } = Object(problem) as { message?: string }
    throw new UserError(message ?? String(problem))
  }
}

/** Files in a folder that the person chose. Its "folder" is an address of Android and no path. */
export const files: Host['files'] = {
  read: async (folder, path) =>
    (await ask<string | null>('read_file', { folder, path })) ?? undefined,
  write: (folder, path, content) => ask('write_file', { folder, path, content }),
  list: (folder) => ask('list_files', { folder }),
}
