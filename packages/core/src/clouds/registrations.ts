import type { CloudKind, Registration } from './types.ts'

/**
 * What the providers know Flugpost by, from the environment of a build or a server. docs/sync.md tells how to get it.
 * This file imports nothing, because the builds of the apps read it as well.
 */
export function registrationsFrom(
  env: Record<string, unknown>,
): Partial<Record<CloudKind, Registration>> {
  const read = (name: string) => {
    const value = env[name]
    return typeof value === 'string' ? value.trim() : ''
  }
  const google = { id: read('GOOGLE_CLIENT_ID'), secret: read('GOOGLE_CLIENT_SECRET') }
  const dropbox = { id: read('DROPBOX_CLIENT_ID') }
  const microsoft = { id: read('MICROSOFT_CLIENT_ID') }
  return {
    ...(google.id && google.secret ? { drive: google } : {}),
    ...(dropbox.id ? { dropbox } : {}),
    ...(microsoft.id ? { onedrive: microsoft } : {}),
  }
}
