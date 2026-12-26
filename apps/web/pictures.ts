import { createHash } from 'node:crypto'
import { globSync, readFileSync } from 'node:fs'
import { basename, extname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'
import { themes } from '../../packages/themes/src/index.ts'

/** The online demo has the pictures that the apps download, see docs/development.md#themes-on-demand. */
const website = 'https://pyrax.github.io/Flugpost/themes/'
const folder = fileURLToPath(new URL('../../packages/themes/pictures', import.meta.url))
const ids = themes.filter(({ onDemand }) => onDemand).map(({ id }) => id)

/**
 * The name of a picture on the website, by its file. It says what is in it. So an app always gets the picture that it
 * was built with, or none, and can tell whether something else came in its place.
 */
export const published = new Map(
  ids.flatMap((id) =>
    globSync(`${id}/**/*.{avif,webp}`, { cwd: folder }).map((file): [string, string] => {
      const print = createHash('sha256')
        .update(readFileSync(`${folder}/${file}`))
        .digest('hex')
      const end = extname(file)
      return [file, `${id}/${basename(file, end)}-${print.slice(0, 32)}${end}`]
    }),
  ),
)

/** Puts the address on the website in the place of each picture that the apps leave out. */
export const leaveOut = (): Plugin => ({
  name: 'leave-out-pictures',
  apply: 'build',
  enforce: 'pre',
  load(id) {
    const name = published.get(relative(folder, id))
    return name && `export default ${JSON.stringify(website + name)}`
  },
})

/** Brings all of them to the website. */
export const publish = (): Plugin => ({
  name: 'publish-pictures',
  apply: (_, { command, mode }) => command === 'build' && mode === 'demo',
  generateBundle() {
    for (const [file, name] of published)
      this.emitFile({
        type: 'asset',
        fileName: `themes/${name}`,
        source: readFileSync(`${folder}/${file}`),
      })
  },
})
