import { formOf, parsed } from '../connectors/request.ts'
import { UserError } from '../context.ts'
import { first } from '../db.ts'
import { sha256 } from '../sha256.ts'
import { post, refused, renew, tokensOf } from './oauth.ts'
import { type Call, type Cloud, type SharedFile, wholeFile } from './types.ts'

const tokens = 'https://api.dropboxapi.com/oauth2/token'
const api = 'https://api.dropboxapi.com/2/files'
const content = 'https://content.dropboxapi.com/2/files'

interface Entry {
  '.tag': string
  id: string
  name: string
  rev: string
}

/** The challenge goes to Dropbox now and the secret behind it with the code, so nobody else can use the code. */
const challengeOf = (secret: string) =>
  btoa(String.fromCharCode(...sha256(new TextEncoder().encode(secret))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')

const upload = (call: Call, name: string, text: string, mode: unknown, expected?: number[]) =>
  call(
    `${content}/upload`,
    {
      method: 'POST',
      headers: {
        'Dropbox-API-Arg': JSON.stringify({ path: `/${name}`, mode, mute: true }),
        'Content-Type': 'application/octet-stream',
      },
      body: text,
      timeout: wholeFile.timeout,
    },
    expected,
  )

/** Uses a folder of its own below "Apps". Dropbox lets Flugpost see nothing else. */
export const dropbox: Cloud = {
  name: 'Dropbox',
  async start({ db, now }, { id }) {
    // Every host has SQLite, and not every host has another good source of randomness.
    const row = await first<{ key: string }>(db, 'SELECT lower(hex(randomblob(32))) AS key')
    const { key } = row as { key: string }
    const query = formOf({
      client_id: id,
      response_type: 'code',
      token_access_type: 'offline',
      // Otherwise the page also asks for the name and the e-mail address.
      scope: 'files.metadata.read files.content.read files.content.write',
      code_challenge: challengeOf(key),
      code_challenge_method: 'S256',
    })
    const url = `https://www.dropbox.com/oauth2/authorize?${query}`
    return { key, url, interval: 0, until: now() + 60 * 60_000 }
  },
  async finish(context, { id }, { key, code }) {
    if (!code) return 'waiting'
    const answer = await post(context, 'Dropbox', tokens, {
      client_id: id,
      grant_type: 'authorization_code',
      code,
      code_verifier: key,
    })
    if (answer.error === 'invalid_grant')
      throw new UserError('Dropbox does not know this code. Copy the whole code, or start again.')
    const result = tokensOf(context, answer)
    if (!result) throw refused('Dropbox', answer)
    return result
  },
  renew: (context, { id }, refresh) =>
    renew(context, 'Dropbox', tokens, { client_id: id, refresh_token: refresh }),
  folder: (call) => ({
    async list() {
      const all: SharedFile[] = []
      let cursor: string | undefined
      do {
        const answer = await call(
          `${api}/list_folder${cursor ? '/continue' : ''}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(cursor ? { cursor } : { path: '' }),
          },
          cursor ? [] : [409],
        )
        // Somebody deleted the folder. It comes back with the first file.
        if (!answer.ok) break
        const page = parsed<{ entries: Entry[]; cursor: string; has_more: boolean }>(answer)
        for (const { '.tag': tag, id, name, rev } of page.entries)
          if (tag === 'file') all.push({ id, name, version: rev })
        cursor = page.has_more ? page.cursor : undefined
      } while (cursor)
      return all
    },
    async read({ id }) {
      const answer = await call(
        `${content}/download`,
        {
          method: 'POST',
          headers: {
            'Dropbox-API-Arg': JSON.stringify({ path: id }),
            'Content-Type': 'application/octet-stream',
          },
          ...wholeFile,
        },
        [409],
      )
      return answer.ok ? answer.text : undefined
    },
    async write(name, text) {
      await upload(call, name, text, 'overwrite')
    },
    async remove({ id }) {
      await call(
        `${api}/delete_v2`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: id }),
        },
        [409],
      )
    },
    async claim(name, text, old) {
      const mode = old ? { '.tag': 'update', update: old.version } : 'add'
      return (await upload(call, name, text, mode, [409])).ok ? 'sure' : 'refused'
    },
  }),
}
