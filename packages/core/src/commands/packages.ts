import { z } from 'zod'
import { command, UserError } from '../context.ts'
import { chunk } from '../db.ts'
import { packageKinds, readPackages, releasesOf } from '../feed/packages.ts'
import { sources } from '../feed/sources.ts'
import { startCalmly, subscribeAll } from '../subscribing.ts'
import { folderNamed } from './folders.ts'

const findPackages = command({
  summary:
    'List the packages a program is made of, from an SBOM (CycloneDX or SPDX as JSON), package.json, composer.json, requirements.txt, pyproject.toml, Cargo.toml, go.mod, Gemfile or .csproj',
  effect: 'read',
  input: z.object({ text: z.string().max(20_000_000) }),
  async run(_, { text }) {
    const found = readPackages(text)
    if (!found)
      throw new UserError(
        'No packages were found in this file. It can be an SBOM as JSON, package.json, composer.json, requirements.txt, pyproject.toml, Cargo.toml, go.mod, a Gemfile or a .csproj file.',
      )
    const { packages, others } = found
    if (packages.length === 0)
      throw new UserError(
        `Nobody announces new versions of what is in this file, which comes from ${others.map(({ from }) => from).join(', ')}.`,
      )
    const names = new Map(sources.map(({ id, name }) => [id, name]))
    return {
      packages: packages.map((entry) => ({ ...entry, service: names.get(entry.kind) ?? '' })),
      others,
    }
  },
})

const followPackages = command({
  summary: 'Subscribe to the new versions of packages, in a folder of their own',
  effect: 'write',
  input: z.object({
    packages: z
      .array(z.object({ kind: z.enum(packageKinds), name: z.string().min(1).max(200) }))
      .min(1, 'Choose at least one package.')
      .max(200, 'Choose at most 200 packages at a time.'),
    folder: z.string().trim().min(1).max(80).default('Releases'),
  }),
  async run(context, { packages, folder }) {
    const known: { url: string; name: string }[] = []
    /** Packages that say nowhere where their new versions are announced. */
    const unknown: string[] = []
    let isReachable = false
    for (const part of chunk(packages, 8))
      await Promise.all(
        part.map(async (entry) => {
          const url = await releasesOf(entry, context.http).then(
            (address) => {
              isReachable = true
              return address
            },
            () => undefined,
          )
          if (url) known.push({ url, name: entry.name })
          else unknown.push(entry.name)
        }),
      )
    if (!isReachable) throw new UserError('npm could not be reached. Try again later.')
    if (known.length === 0) return { added: 0, unknown }
    const folderId = await folderNamed(context, folder)
    const added = await subscribeAll(
      context,
      known.map((feed) => ({ ...feed, folderId })),
    )
    await startCalmly(context, added)
    context.changed('feeds')
    return { added: added.length, unknown }
  },
})

export const packageCommands = {
  'packages.find': findPackages,
  'packages.follow': followPackages,
}
