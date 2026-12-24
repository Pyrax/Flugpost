import { type Disk, type FileLog, writeCarefully } from '../careful.ts'
import { type Context, UserError } from '../context.ts'
import { ask, at, bearer, refusal, request, toBase64 } from './request.ts'
import type { Connector, Item } from './types.ts'

const suggests = { bookmarks: true, summaries: true }
const key = { id: 'key', label: 'Key', secret: true }

/** Files keep up with later notes, but one that a person changed stays as it is. */
async function saveFile(
  disk: Disk,
  { file, id, title, markdown }: Item,
  folder = '',
  log: FileLog,
): Promise<void> {
  const inside = (path: string) =>
    [...folder.split('/'), ...path.split('/')].filter(Boolean).join('/')
  // A test is no article and has no file of its own.
  const source = file ?? {
    path: `${title}.md`,
    otherPath: `${title} (${id.slice(-4)}).md`,
    content: `# ${title}\n\n${markdown}\n`,
    source: { kind: 'article' as const, id },
  }
  await writeCarefully(disk, log, {
    ...source,
    path: inside(source.path),
    otherPath: inside(source.otherPath),
  })
}
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

/** Notes that are files, in a vault or a repository. */
export const files: Connector[] = [
  {
    id: 'obsidian',
    name: 'Obsidian (Local REST API)',
    group: 'notes',
    help: 'For a vault on this computer or in your network. Install the plugin Local REST API in Obsidian, switch on its HTTP server and copy the key from its settings. Obsidian has to be open. When it runs on another computer than Flugpost, also set Binding host to 0.0.0.0 there under Advanced settings.',
    link: 'https://community.obsidian.md/plugins/obsidian-local-rest-api',
    fields: [
      { id: 'url', label: 'Address', value: 'http://127.0.0.1:27123' },
      key,
      { id: 'folder', label: 'Folder in the vault', value: 'Flugpost', optional: true },
    ],
    suggests,
    takes: ['bookmarks', 'summaries'],
    updates: true,
    async prepare(context, values) {
      const { url = '' } = values
      // The plugin makes its certificate itself, so nothing trusts it.
      if (/^https:/i.test(url))
        await context.http(at(url, '/'), { own: true }).catch((error) => {
          if (error instanceof UserError) throw error
          throw new UserError(
            'Obsidian could not be reached with https. Switch on the HTTP server in the plugin and enter its address, such as http://127.0.0.1:27123.',
          )
        })
      return values
    },
    async send(context, { url = '', key, folder }, item, log) {
      const address = (path: string) => at(url, `/vault/${encodePath(path)}`)
      await saveFile(
        {
          read: (path) => readFile(context, address(path), bearer(key)),
          async write(path, body) {
            await request(context, address(path), {
              method: 'PUT',
              headers: { ...bearer(key), 'Content-Type': 'text/markdown' },
              body,
            })
          },
        },
        item,
        folder,
        log,
      )
    },
  },
  {
    id: 'github-files',
    name: 'GitHub (Markdown files)',
    group: 'notes',
    help: 'Every item becomes a Markdown file in a repository, for example for a site or a vault kept in Git. The token needs access to this repository and the permission Contents: Read and write.',
    link: 'https://github.com/settings/personal-access-tokens/new',
    fields: [
      { id: 'repo', label: 'Repository', placeholder: 'name/repository' },
      { ...key, label: 'Token' },
      { id: 'folder', label: 'Folder', value: 'news', optional: true },
    ],
    suggests,
    takes: ['bookmarks', 'summaries'],
    updates: true,
    async send(context, { repo = '', key, folder }, item, log) {
      const address = (path: string) =>
        `https://api.github.com/repos/${repoOf(repo)}/contents/${encodePath(path)}`
      const headers = github(key)
      let sha: string | undefined
      await saveFile(
        {
          async read(path) {
            sha = undefined
            const text = await readFile(context, address(path), headers)
            if (text === undefined) return undefined
            const old = JSON.parse(text) as { sha?: string; content?: string }
            sha = old.sha
            return fromBase64(old.content ?? '')
          },
          async write(path, content) {
            await request(context, address(path), {
              method: 'PUT',
              headers,
              json: { message: `Save ${item.title}`, content: toBase64(content), sha },
            })
          },
        },
        item,
        folder,
        log,
      )
    },
  },
]

/** Undefined when nothing is there. Any other refusal must not look like an empty place. */
async function readFile(
  context: Context,
  address: string,
  headers: Record<string, string>,
): Promise<string | undefined> {
  const response = await ask(context, address, { headers })
  if (response.ok) return response.text
  if (response.status === 404) return undefined
  throw refusal(address, response)
}

const fromBase64 = (text: string) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(text.replace(/\s/g, '')), (char) => char.charCodeAt(0)),
  )

export const github = (key?: string) => ({
  ...bearer(key),
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
})

/** Accepts name/repository as well as the address of the repository. */
export const repoOf = (text: string) => {
  const [owner, name] = text
    .trim()
    .replace(/^(?:(?:https?|ssh):\/\/)?(?:www\.|git@)?github\.com[/:]/i, '')
    .replace(/[?#].*$/, '')
    .split('/')
  if (!owner || !name) throw new UserError('Enter the repository as name/repository.')
  return `${owner}/${name.replace(/\.git$/, '')}`
}
