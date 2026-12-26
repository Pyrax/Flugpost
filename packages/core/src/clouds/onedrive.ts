import { parsed } from '../connectors/request.ts'
import { withCode } from './oauth.ts'
import { type Cloud, type SharedFile, wholeFile } from './types.ts'

const graph = 'https://graph.microsoft.com/'
const folder = `${graph}v1.0/me/drive/special/approot`
const login = 'https://login.microsoftonline.com/common/oauth2/v2.0'

interface Page {
  value: { id: string; name: string; cTag?: string; eTag?: string; file?: object }[]
  '@odata.nextLink'?: string
}

/** Uses a folder of its own below "Apps". Microsoft lets Flugpost see nothing else. */
export const onedrive: Cloud = {
  name: 'OneDrive',
  ...withCode({
    name: 'Microsoft',
    codes: `${login}/devicecode`,
    tokens: `${login}/token`,
    scope: 'offline_access Files.ReadWrite.AppFolder',
  }),
  folder: (call) => ({
    async list() {
      const all: SharedFile[] = []
      let next: string | undefined = `${folder}/children?$top=200`
      // The token goes along, so the next page has to be at Microsoft as well.
      while (next?.startsWith(graph)) {
        const answer = await call(next, undefined, [404])
        // Microsoft makes the folder with the first file, and again after someone deleted it.
        if (!answer.ok) break
        const page: Page = parsed(answer)
        for (const { id, name, cTag, eTag, file } of page.value)
          if (file) all.push({ id, name, version: cTag ?? eTag })
        next = page['@odata.nextLink']
      }
      return all
    },
    async read({ name }) {
      const answer = await call(`${folder}:/${name}:/content`, wholeFile, [404])
      return answer.ok ? answer.text : undefined
    },
    async write(name, text) {
      await call(`${folder}:/${name}:/content`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: text,
        timeout: wholeFile.timeout,
      })
    },
    async remove({ name }) {
      await call(`${folder}:/${name}`, { method: 'DELETE' }, [404])
    },
  }),
}
