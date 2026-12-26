import type { Context } from '../context.ts'
import type { HttpOptions, HttpResponse } from '../http.ts'

export const cloudKinds = ['drive', 'dropbox', 'onedrive'] as const
export type CloudKind = (typeof cloudKinds)[number]

/** What a provider knows Flugpost by. The build writes it into the apps, and a server gets it from its settings. */
export interface Registration {
  id: string
  /** Only Google wants one, also from apps that cannot keep it to themselves. It opens nothing on its own. */
  secret?: string
}

/** What opens the folder of Flugpost, and nothing else in the storage. */
export interface Tokens {
  refresh: string
  access: string
  /** When `access` ends. */
  until: number
}

/** Everything that someone needs to say yes on the page of a provider. */
export interface Invitation {
  /** Without a code, the page shows one that the person brings back. */
  code?: string
  url: string
  /** Seconds between two questions whether the person is done. */
  interval: number
  /** Belongs to this sign-in and stays in the engine. `finish` wants it back. */
  key: string
  /** When the provider forgets this sign-in. */
  until: number
}

/** A file may hold everything of one device, and it may have to come through a slow connection. */
export const wholeFile = { maxBytes: 60_000_000, timeout: 120_000 }

/** One file in the folder where devices meet. */
export interface SharedFile {
  id: string
  name: string
  /** Changes together with the content. Without it, the file is read every time. */
  version?: string
}

/** A folder where every device keeps files of its own, so that no device ever writes over another. */
export interface SharedFolder {
  list(): Promise<SharedFile[]>
  /** Undefined when the file is gone. */
  read(file: SharedFile): Promise<string | undefined>
  /** `old` is the file of that name, when there is one. */
  write(name: string, text: string, old?: SharedFile): Promise<void>
  /** Another device may have done it already. */
  remove(file: SharedFile): Promise<void>
  /**
   * Writes a small file only when it still is `old`, or when there is none yet. Some storages take no notice of that, so
   * a yes may be a maybe. Without it, a storage offers nothing of the kind.
   */
  claim?(name: string, text: string, old?: SharedFile): Promise<'sure' | 'maybe' | 'refused'>
}

/** Sends a request with the right token and turns refusals into sentences. The answers in `expected` come back. */
export type Call = (
  url: string,
  options?: HttpOptions,
  expected?: number[],
) => Promise<HttpResponse>

export interface Cloud {
  /** The storage, such as "Google Drive". */
  name: string
  start(context: Context, registration: Registration): Promise<Invitation>
  /** The tokens, as soon as the person is done on the page. */
  finish(
    context: Context,
    registration: Registration,
    answer: { key: string; code?: string },
  ): Promise<Tokens | 'waiting' | 'slower'>
  /** Undefined when the person took the permission back. */
  renew(context: Context, registration: Registration, refresh: string): Promise<Tokens | undefined>
  folder(call: Call): SharedFolder
}
