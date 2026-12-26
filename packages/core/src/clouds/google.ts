import { parsed } from '../connectors/request.ts'
import { UserError } from '../context.ts'
import { withCode } from './oauth.ts'
import { type Cloud, type SharedFile, wholeFile } from './types.ts'

const files = 'https://www.googleapis.com/drive/v3/files'
const uploads = 'https://www.googleapis.com/upload/drive/v3/files'

interface Page {
  files: { id: string; name: string; md5Checksum?: string }[]
  nextPageToken?: string
}
const fields = encodeURIComponent('nextPageToken,files(id,name,md5Checksum)')

/** Uses the hidden folder that Google Drive has for every app. Flugpost cannot see any other file. */
export const google: Cloud = {
  name: 'Google Drive',
  ...withCode({
    name: 'Google',
    codes: 'https://oauth2.googleapis.com/device/code',
    tokens: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/drive.appdata',
  }),
  folder: (call) => ({
    async list() {
      const all: SharedFile[] = []
      let next: string | undefined
      do {
        const page = parsed<Page>(
          await call(
            `${files}?spaces=appDataFolder&pageSize=1000&fields=${fields}${next ? `&pageToken=${encodeURIComponent(next)}` : ''}`,
          ),
        )
        for (const { id, name, md5Checksum: version } of page.files) all.push({ id, name, version })
        next = page.nextPageToken
      } while (next)
      return all
    },
    async read({ id }) {
      const answer = await call(`${files}/${id}?alt=media`, wholeFile, [404])
      return answer.ok ? answer.text : undefined
    },
    async write(name, text, old) {
      // The way for files of any size: first the name, then the content to the address that comes back.
      const start = await call(`${uploads}${old ? `/${old.id}` : ''}?uploadType=resumable`, {
        method: old ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify(old ? {} : { name, parents: ['appDataFolder'] }),
      })
      const address = start.headers.get('location')
      if (!address) throw new UserError('Google Drive did not take the file. Try again later.')
      await call(address, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: text,
        timeout: wholeFile.timeout,
      })
    },
    async remove({ id }) {
      await call(`${files}/${id}`, { method: 'DELETE' }, [404])
    },
  }),
}
