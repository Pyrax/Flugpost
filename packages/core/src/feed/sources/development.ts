import { complete } from '../../address.ts'
import { UserError } from '../../context.ts'
import type { Http } from '../../http.ts'
import { encode, type FeedSource, json, safelyDecoded } from './types.ts'

/** Without https, a first part that looks like a server is one when an owner and a project follow. */
const withServer = (text: string) =>
  /^[^/\s@]+[.:][^/\s@]*\/[^/\s]+\/[^/\s]/.test(text) ? complete(text) : text

/** The project on GitHub that a package at npm names. Some write it as github:owner/name or only as owner/name. */
export async function projectAtNpm(name: string, http: Http): Promise<string | undefined> {
  const answer = await http(
    `https://registry.npmjs.org/${encode(name).replace(/^%40/, '@')}/latest`,
  )
  if (answer.status === 429 || answer.status >= 500)
    throw new UserError('npm did not answer. Try again later.')
  const { repository } = answer.ok ? JSON.parse(answer.text) : {}
  const address = String(repository?.url ?? repository ?? '')
  return (/github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/#]|$)/.exec(address) ??
    /^(?:github:)?([\w.-]+\/[\w.-]+?)(?:\.git)?(?:#.*)?$/.exec(address))?.[1]
}

/** New versions, outages and articles for developers. */
export const development: FeedSource[] = [
  {
    id: 'github',
    name: 'GitHub',
    isPopular: true,
    group: 'Development',
    about: 'New releases of a project, or what a person does',
    label: 'owner/project or person',
    example: 'tauri-apps/tauri',
    host: /^github\.com$/,
    rules: [
      // The address of a feed stays as it is.
      [/^(?:https?:\/\/)?(?:www\.)?(github\.com\/\S+\.atom(?:\?\S*)?)$/, 'https://$1'],
      [/^(?:.*github\.com\/)?([\w.-]+\/[\w.-]+)\/tags/, 'https://github.com/$1/tags.atom'],
      [
        /^(?:.*github\.com\/)?([\w.-]+\/[\w.-]+)\/commits\/([^\s?#]+)/,
        'https://github.com/$1/commits/$2.atom',
      ],
      [/^(?:.*github\.com\/)?([\w.-]+\/[\w.-]+)\/commits/, 'https://github.com/$1/commits.atom'],
      [
        /^(?:.*github\.com[/:])?([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/?#].*)?$/,
        'https://github.com/$1/releases.atom',
      ],
      [/^(?:.*github\.com\/)?@?([\w.-]+)\/?(?:[?#].*)?$/, 'https://github.com/$1.atom'],
    ],
  },
  {
    id: 'gitlab',
    name: 'GitLab',
    group: 'Development',
    about: 'New versions of a project',
    label: 'group/project or link',
    example: 'gitlab-org/gitlab-runner',
    rules: [
      [
        /^(https?:\/\/[^/]+)\/([^\s?#]+?)(?:\.git)?\/?(?:\/-\/.*)?(?:[?#].*)?$/i,
        '$1/$2/-/tags?format=atom&sort=updated_desc',
      ],
      [
        /^([\w.-]+(?:\/[\w.-]+?)+)(?:\.git)?\/?$/,
        'https://gitlab.com/$1/-/tags?format=atom&sort=updated_desc',
      ],
    ],
    prepare: withServer,
  },
  {
    id: 'codeberg',
    name: 'Codeberg and Forgejo',
    group: 'Development',
    about: 'New versions of a project',
    label: 'owner/project or link',
    example: 'forgejo/forgejo',
    host: /^codeberg\.org$/,
    rules: [
      // The tags hold the releases with their notes too. Some projects set nothing but tags.
      [/^(https?:\/\/[^/]+)\/([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i, '$1/$2/tags.rss'],
      [/^([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/, 'https://codeberg.org/$1/tags.rss'],
    ],
    prepare: withServer,
  },
  {
    id: 'npm',
    name: 'npm',
    group: 'Development',
    about: 'New releases of a JavaScript package',
    label: 'Package',
    example: 'react',
    host: /^(?:www\.)?npmjs\.com$/,
    async search(text, http) {
      const link = /\/package\/((?:(?:@|%40)[^/%]+(?:\/|%2F))?[^/?#]+)/i.exec(text)?.[1]
      if (!link && /^https?:/i.test(text)) return []
      const name = safelyDecoded(link ?? text)
      // A link means this one package. The search would offer others too, and it only takes 2 to 64 characters.
      if (link || name.length < 2 || name.length > 64) {
        const project = await projectAtNpm(name, http)
        if (!project)
          throw new UserError(
            'This package does not exist or names no project on GitHub, so its releases cannot be followed.',
          )
        return [{ url: `https://github.com/${project}/releases.atom`, title: name }]
      }
      const { objects } = await json<{
        objects: {
          package: { name: string; description?: string; links?: { repository?: string } }
        }[]
      }>(http, `https://registry.npmjs.org/-/v1/search?size=8&text=${encode(name)}`)
      return objects.flatMap(({ package: { name, description, links } }) => {
        const project = /github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/#]|$)/.exec(
          links?.repository ?? '',
        )?.[1]
        return project
          ? [
              {
                url: `https://github.com/${project}/releases.atom`,
                title: name,
                about: description,
              },
            ]
          : []
      })
    },
    note: 'npm has no feeds of its own, so the releases come from the project on GitHub.',
  },
  {
    id: 'pypi',
    name: 'PyPI',
    group: 'Development',
    about: 'New versions of a Python package',
    label: 'Package',
    example: 'requests',
    host: /^pypi\.org$/,
    rules: [
      [/\/(?:project|pypi|simple)\/([\w.-]+)/, 'https://pypi.org/rss/project/$1/releases.xml'],
      // A name, also with a version behind it or in the command that installs it.
      [
        /^(?:(?:.*\bpip3? install|uv add) +(?:-\S+ +)*["']?)?([\w.-]+)(?:(?: +v?\d| *[[<>=!~;@"']).*)?$/,
        'https://pypi.org/rss/project/$1/releases.xml',
      ],
    ],
  },
  {
    id: 'crates',
    name: 'crates.io',
    group: 'Development',
    about: 'New versions of a Rust crate',
    label: 'Crate',
    example: 'serde',
    host: /^crates\.io$/,
    rules: [
      [/\/crates\/([\w-]+)/, 'https://static.crates.io/rss/crates/$1.xml'],
      // A name, also with a version behind it or in the command that adds it.
      [
        /^(?:cargo (?:add|install) +)?([\w-]+)(?:(?:@| *=| +-| +v?\d).*)?$/,
        'https://static.crates.io/rss/crates/$1.xml',
      ],
    ],
    note: 'Write the name as crates.io does, with the same capitals, hyphens and underscores.',
  },
  {
    id: 'packagist',
    name: 'Packagist',
    group: 'Development',
    about: 'New versions of a PHP package',
    label: 'vendor/package',
    example: 'symfony/console',
    host: /^packagist\.org$/,
    rules: [
      [/^(?:.*\/packages\/)?([\w.-]+\/[\w.-]+)$/, 'https://packagist.org/feeds/package.$1.rss'],
    ],
  },
  {
    id: 'rubygems',
    name: 'RubyGems',
    group: 'Development',
    about: 'New versions of a Ruby gem',
    label: 'Gem',
    example: 'rails',
    host: /^rubygems\.org$/,
    rules: [
      [
        // Also a line of a Gemfile, or the command that installs the gem. Other links are not a gem.
        /^(?:.*\/gems\/|gem\s+(?:install\s+)?["']?)?([\w.-]+)(?![\w.:-])/,
        'https://rubygems.org/gems/$1/versions.atom',
      ],
    ],
  },
  {
    id: 'nuget',
    name: 'NuGet',
    group: 'Development',
    about: 'New versions of a .NET package',
    label: 'Package',
    example: 'Newtonsoft.Json',
    host: /^nuget\.org$/,
    rules: [
      [/\/packages?\/([\w.-]+)/i, 'https://www.nuget.org/packages/$1/atom.xml'],
      // A name, also with a version behind it. Anything else would be cut to the name of another package.
      [/^([\w.-]+)(?:[/@ ]+v?\d\S*)?$/, 'https://www.nuget.org/packages/$1/atom.xml'],
    ],
  },
  {
    id: 'status-page',
    name: 'Status pages',
    isPopular: true,
    group: 'Development',
    about: 'Outages of a service such as GitHub, Cloudflare, Claude, Discord or Zoom',
    label: 'Name of a well-known service, or the address of its status page',
    example: 'githubstatus.com',
    rules: [
      [/^github$/i, 'https://www.githubstatus.com/history.atom'],
      [/^cloudflare$/i, 'https://www.cloudflarestatus.com/history.atom'],
      [/^(?:claude|anthropic)$/i, 'https://status.claude.com/history.atom'],
      [/^(?:openai|chatgpt)$/i, 'https://status.openai.com/feed.rss'],
      [/^(?:aws|amazon)$/i, 'https://status.aws.amazon.com/rss/all.rss'],
      [/^google cloud$/i, 'https://status.cloud.google.com/en/feed.atom'],
      [/^azure$/i, 'https://rssfeed.azure.status.microsoft/en-us/status/feed/'],
      [/^slack$/i, 'https://status.slack.com/feed/rss'],
      [/^vercel$/i, 'https://www.vercel-status.com/history.atom'],
      [/^netlify$/i, 'https://www.netlifystatus.com/history.atom'],
      [/^npm$/i, 'https://status.npmjs.org/history.atom'],
      [/^stripe$/i, 'https://www.stripestatus.com/history.atom'],
      [/^notion$/i, 'https://www.notion-status.com/history.atom'],
      [/^discord$/i, 'https://discordstatus.com/history.atom'],
      [/^reddit$/i, 'https://www.redditstatus.com/history.atom'],
      [/^zoom$/i, 'https://status.zoom.us/history.atom'],
      [/^jira$/i, 'https://jira-software.status.atlassian.com/history.atom'],
      [/^(confluence|bitbucket|trello)$/i, 'https://$1.status.atlassian.com/history.atom'],
      [
        /^(figma|twilio|mongodb|digitalocean|dropbox|hubspot)$/i,
        'https://status.$1.com/history.atom',
      ],
      [/^(?:https?:\/\/)?([\w-]+(?:\.[\w-]+)+)/, 'https://$1/history.atom'],
    ],
    note: 'Any status page made with Statuspage works. For others, paste the address of their feed above.',
  },
  {
    id: 'stack-overflow',
    name: 'Stack Overflow',
    group: 'Development',
    about: 'New questions about a topic, also from the other sites of Stack Exchange',
    label: 'Tag, or a link to one',
    example: 'rust',
    host: /^stackoverflow\.com$|\.stackexchange\.com$|^(serverfault|superuser|askubuntu)\.com$/,
    rules: [
      [
        /^(?:https?:\/\/)?([\w.-]+)\/(?:questions\/tagged|tags)\/([^\s/?#]+)/,
        'https://$1/feeds/tag?tagnames=$2&sort=newest',
      ],
      [/^(?:https?:\/\/)?([\w.-]+)\/(question|user)s\/(\d+)/, 'https://$1/feeds/$2/$3'],
      // Any other link is opened as it is: it is a feed, or a page that names its feeds.
      [/^https?:\/\/([^/?#]+)\/?(?:questions\/?)?(?:[?#].*)?$/, 'https://$1/feeds'],
      [/^\[?([^\s\]/]+)\]?$/, 'https://stackoverflow.com/feeds/tag?tagnames=$1&sort=newest'],
    ],
  },
  {
    id: 'dev-to',
    name: 'DEV Community',
    group: 'Development',
    about: 'Articles by a person or about a topic',
    label: '@person or #topic',
    example: '#webdev',
    host: /^dev\.to$/,
    rules: [
      [/^#([\w-]+)$/, 'https://dev.to/feed/tag/$1'],
      [/\/(?:t|feed\/tag)\/([\w-]+)/, 'https://dev.to/feed/tag/$1'],
      [/^(?:https?:\/\/)?(?:www\.)?dev\.to\/(?:feed\/)?@?([\w-]+)/, 'https://dev.to/feed/$1'],
      [/^@?([\w-]+)$/, 'https://dev.to/feed/$1'],
    ],
  },
]
