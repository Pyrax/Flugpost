import { UserError } from '../context.ts'
import type { Http } from '../http.ts'
import { pageMark } from './page.ts'

export const sourceGroups = [
  'News and blogs',
  'Video and audio',
  'Social',
  'Development',
  'Security',
  'Science',
  'Leisure',
] as const

/** What a search inside a service found. */
export interface SourceHit {
  url: string
  title: string
  about?: string
}

/**
 * A service whose feeds are known. Typing a name is enough: nobody has to look for the address of a feed.
 * A new service is one entry in the list below.
 */
export interface FeedSource {
  id: string
  name: string
  group: (typeof sourceGroups)[number]
  about: string
  /** Names the field. */
  label: string
  /** A real one, shown in the empty field and used to check that the service still works. */
  example: string
  /**
   * The first pattern that matches what was typed decides about the address: `$1` stands for the first group.
   * `$language` and `$country` are filled in too.
   */
  rules?: [pattern: RegExp, address: string][]
  /** Writes what was typed the way the service does. */
  prepare?(text: string): string
  /** Pasted links to these hosts are understood in every field for addresses. */
  host?: RegExp
  /** What people write for a place in this service, such as r/linux. Understood everywhere too. */
  short?: RegExp
  /** For links to anything else at this service: what to look for in the page, and the address it leads to. */
  inside?: [pattern: RegExp, address: string]
  /** For services that need a search to find the address. */
  search?(text: string, http: Http): Promise<SourceHit[]>
  /** What a person should know before. */
  note?: string
  /** Shown before someone asks for all of them. */
  isPopular?: boolean
}

const json = async <T>(http: Http, url: string): Promise<T> => {
  const response = await http(url, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new UserError('The service did not answer. Try again later.')
  return JSON.parse(response.text) as T
}
const encode = encodeURIComponent

const anything = /^(.+)$/s

export const sources: FeedSource[] = [
  // News and blogs
  {
    id: 'google-news',
    name: 'Google News',
    isPopular: true,
    group: 'News and blogs',
    about: 'Everything the press writes about a company, a place or a topic',
    label: 'Search words',
    example: 'night trains',
    rules: [
      [
        anything,
        'https://news.google.com/rss/search?q=$1&hl=$language&gl=$country&ceid=$country:$language',
      ],
    ],
    note: 'Google allows this for personal use only. Google sees which searches this server or device asks for.',
  },
  {
    id: 'bing-news',
    name: 'Bing News',
    group: 'News and blogs',
    about: 'Another search through the press',
    label: 'Search words',
    example: 'night trains',
    rules: [[anything, 'https://www.bing.com/news/search?q=$1&format=rss&setlang=$language']],
  },
  {
    id: 'substack',
    name: 'Substack',
    isPopular: true,
    group: 'News and blogs',
    about: 'A newsletter without the e-mails',
    label: 'Name or link of the newsletter',
    example: 'astralcodexten',
    host: /(^|\.)substack\.com$/,
    rules: [
      [/open\.substack\.com\/pub\/([\w-]+)/, 'https://$1.substack.com/feed'],
      [/^(?:https?:\/\/)?(?:www\.)?substack\.com\/@([\w-]+)/, 'https://$1.substack.com/feed'],
      [/^(?:https?:\/\/)?(?!www\.)([\w-]+)\.substack\.com/, 'https://$1.substack.com/feed'],
      [/^https?:\/\/([^/]+)/, 'https://$1/feed'],
      [/^@?([\w-]+)$/, 'https://$1.substack.com/feed'],
    ],
  },
  {
    id: 'medium',
    name: 'Medium',
    group: 'News and blogs',
    about: 'A writer, a publication or a topic',
    label: '@writer, publication or #topic',
    example: '@Medium',
    host: /^medium\.com$/,
    rules: [
      [/(?:#|\/tag\/)([\w-]+)/, 'https://medium.com/feed/tag/$1'],
      [/(@[\w.-]+)/, 'https://medium.com/feed/$1'],
      [
        /^(?:(?:https?:\/\/)?(?:www\.)?medium\.com\/)?([\w-]+)\/?(?:[?#].*)?$/,
        'https://medium.com/feed/$1',
      ],
      // Writers with an address of their own, such as name.medium.com or a whole website.
      [/^(?:https?:\/\/)?((?!(?:www\.)?medium\.com)[\w-]+(?:\.[\w-]+)+)/, 'https://$1/feed'],
    ],
  },
  {
    id: 'wordpress',
    name: 'WordPress',
    group: 'News and blogs',
    about: 'Every WordPress site has a feed, also for one category or one author',
    label: 'Address of the site, a category or an author',
    example: 'https://wordpress.org/news/',
    rules: [[/^(?:https?:\/\/)?([^\s?#]+?)\/?(?:[?#].*)?$/, 'https://$1/feed/']],
  },
  {
    id: 'tumblr',
    name: 'Tumblr',
    group: 'News and blogs',
    about: 'A blog on Tumblr',
    label: 'Name of the blog',
    example: 'staff',
    host: /(^|\.)tumblr\.com$/,
    rules: [
      [/^(?:https?:\/\/)?(?!www\.)([\w-]+)\.tumblr\.com/, 'https://$1.tumblr.com/rss'],
      [/tumblr\.com\/(?:blog\/(?:view\/)?)?([\w-]+)/, 'https://$1.tumblr.com/rss'],
      [/^(?:https?:\/\/)?@?([\w-]+)/, 'https://$1.tumblr.com/rss'],
    ],
  },
  {
    id: 'wikipedia',
    name: 'Wikipedia',
    group: 'News and blogs',
    about: 'Every change to one article',
    label: 'Title of the article',
    example: 'Airship',
    host: /(^|\.)wikipedia\.org$/,
    rules: [
      [
        /^https?:\/\/(\w+)(?:\.m)?\.wikipedia\.org\/wiki\/([^?#]+)/,
        'https://$1.wikipedia.org/w/index.php?title=$2&action=history&feed=atom',
      ],
      [
        /^([^/]+)$/,
        'https://$language.wikipedia.org/w/index.php?title=$1&action=history&feed=atom',
      ],
    ],
  },
  {
    id: 'openrss',
    name: 'Open RSS',
    group: 'News and blogs',
    about: 'Makes feeds for many websites that have none',
    label: 'Address of the page',
    example: 'https://www.reuters.com/world',
    rules: [[/^(?:https?:\/\/)?(?:www\.)?([^\s]+)/, 'https://openrss.org/$1']],
    note: 'A free service of a non-profit. It sees which pages you follow.',
  },
  {
    id: 'rsshub',
    name: 'RSSHub',
    group: 'News and blogs',
    about: 'Thousands of ready-made feeds for sites without one, such as Telegram channels',
    label: 'Route, or the address on your own RSSHub',
    example: '/telegram/channel/durov',
    rules: [
      [/^(https?:\/\/\S+)/, '$1'],
      [/^\/?([^\s]+)/, 'https://rsshub.app/$1'],
    ],
    note: 'Routes are listed on docs.rsshub.app. The public server is often busy. A server of your own is more reliable.',
  },

  // Video and audio
  {
    id: 'youtube',
    name: 'YouTube',
    isPopular: true,
    group: 'Video and audio',
    about: 'New videos of a channel or a playlist, without an account',
    label: 'Channel or link',
    example: '@veritasium',
    host: /(^|\.)youtube\.com$|^youtu\.be$/,
    inside: [
      /"(?:externalId|channelId)":"(UC[\w-]{22})"/,
      'https://www.youtube.com/feeds/videos.xml?channel_id=$1',
    ],
    rules: [
      [/[?&]list=((?:PL|UU|OL)[\w-]+)/, 'https://www.youtube.com/feeds/videos.xml?playlist_id=$1'],
      [
        /^(?:.*\/channel\/)?(UC[\w-]{22})/,
        'https://www.youtube.com/feeds/videos.xml?channel_id=$1',
      ],
      [/youtube\.com\/((?:c|user)\/[^/?#]+)/, 'https://www.youtube.com/$1'],
      [
        /^(?:.*youtube\.com\/)?@?(?!watch|shorts|feed|results|live)([\w.-]+)(?:\/\w*)?(?:[?#].*)?$/,
        'https://www.youtube.com/@$1',
      ],
    ],
  },
  {
    id: 'podcast',
    name: 'Podcasts',
    isPopular: true,
    group: 'Video and audio',
    about: 'Find a podcast by its name and listen right here',
    label: 'Name of the podcast, or a link from Apple Podcasts',
    example: 'Darknet Diaries',
    host: /^podcasts\.apple\.com$/,
    async search(text, http) {
      const id = /\/id(\d+)/.exec(text)?.[1]
      const { results } = await json<{
        results: { feedUrl?: string; collectionName?: string; artistName?: string }[]
      }>(
        http,
        id
          ? `https://itunes.apple.com/lookup?entity=podcast&id=${id}`
          : `https://itunes.apple.com/search?media=podcast&limit=8&term=${encode(text)}`,
      )
      return results.flatMap(({ feedUrl, collectionName, artistName }) =>
        feedUrl ? [{ url: feedUrl, title: collectionName ?? feedUrl, about: artistName }] : [],
      )
    },
  },
  {
    id: 'vimeo',
    name: 'Vimeo',
    group: 'Video and audio',
    about: 'New videos of a person or a channel',
    label: 'Name or link',
    example: 'vimeo.com/channels/staffpicks',
    host: /^vimeo\.com$/,
    rules: [
      [/channels\/([\w-]+)/, 'https://vimeo.com/channels/$1/videos/rss'],
      [/^(?:.*vimeo\.com\/)?([\w-]+)/, 'https://vimeo.com/$1/videos/rss'],
    ],
  },
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    group: 'Video and audio',
    about: 'New tracks of an artist',
    label: 'Name or link',
    example: 'nasa',
    host: /^soundcloud\.com$/,
    rules: [[/^(?:.*soundcloud\.com\/)?@?([\w-]+)/, 'https://soundcloud.com/$1']],
    inside: [
      /soundcloud:users:(\d+)/,
      'https://feeds.soundcloud.com/users/soundcloud:users:$1/sounds.rss',
    ],
  },

  // Social
  {
    id: 'reddit',
    name: 'Reddit',
    isPopular: true,
    group: 'Social',
    about: 'A community, a person or a search',
    label: 'r/community, u/person or search words',
    example: 'r/linux',
    host: /(^|\.)reddit\.com$/,
    short: /^\/?[ru]\/[\w+-]+$/,
    rules: [
      [/(?:^|\/)r\/([\w+]+)\/?(?:[?#].*)?$/, 'https://www.reddit.com/r/$1/.rss'],
      [
        /(?:^|\/)r\/([\w+]+)\/top\/?(?:\?(?:.*&)?t=(\w+).*)?$/,
        'https://www.reddit.com/r/$1/top/.rss?t=$2',
      ],
      [/(?:^|\/)r\/([\w+]+)\/(new|rising|hot)\/?/, 'https://www.reddit.com/r/$1/$2/.rss'],
      [/(?:^|\/)r\/([\w+]+)\/(?:comments|wiki|about)/, 'https://www.reddit.com/r/$1/.rss'],
      [/(?:^|\/)(?:u|user)\/([\w-]+)/, 'https://www.reddit.com/user/$1/.rss'],
      [/^([^/]+)$/, 'https://www.reddit.com/search.rss?q=$1&sort=new'],
    ],
  },
  {
    id: 'mastodon',
    name: 'Mastodon',
    isPopular: true,
    group: 'Social',
    about: 'A person or a hashtag on any server',
    label: '@name@server or #hashtag',
    example: '@Mastodon@mastodon.social',
    short: /^@[\w.-]+@[\w-]+\.[\w.-]+$/,
    rules: [
      [/^@?([\w.-]+)@([\w-]+\.[\w.-]+)$/, 'https://$2/@$1.rss'],
      [/^#(\w+)$/, 'https://mastodon.social/tags/$1.rss'],
      [/^https?:\/\/([^/]+)\/@([\w.-]+)\/?$/, 'https://$1/@$2.rss'],
      [/^https?:\/\/([^/]+)\/tags\/(\w+)/, 'https://$1/tags/$2.rss'],
    ],
  },
  {
    id: 'telegram',
    name: 'Telegram channels',
    isPopular: true,
    group: 'Social',
    about: 'The posts of a public channel, without an account',
    label: '@channel or link',
    example: '@telegram',
    host: /^(t\.me|telegram\.me)$/,
    rules: [
      [
        /^(?:https?:\/\/)?(?:t|telegram)\.me\/(?:s\/)?(?![+]|joinchat)(\w{4,})/,
        `https://t.me/s/$1${pageMark}`,
      ],
      [/^@?(\w{4,})$/, `https://t.me/s/$1${pageMark}`],
    ],
    note: 'Some channels do not show their posts on the web, and groups never do.',
  },
  {
    id: 'bluesky',
    name: 'Bluesky',
    isPopular: true,
    group: 'Social',
    about: 'The posts of a person',
    label: 'Name or link',
    example: 'bsky.app',
    host: /^bsky\.app$/,
    rules: [
      [/profile\/([^/?#]+)/, 'https://bsky.app/profile/$1/rss'],
      [/^@?([\w-]+(?:\.[\w-]+)+)$/, 'https://bsky.app/profile/$1/rss'],
      [/^@?([\w-]+)$/, 'https://bsky.app/profile/$1.bsky.social/rss'],
    ],
  },
  {
    id: 'lemmy',
    name: 'Lemmy',
    group: 'Social',
    about: 'A community on any server',
    label: 'community@server or link',
    example: 'technology@lemmy.world',
    rules: [
      // A community from another server, as in lemmy.world/c/linux@lemmy.ml, is best read where it lives.
      [
        /^(?:!|(?:https?:\/\/[^/]+\/)?c\/)?(\w+)@([\w-]+\.[\w.-]+)$/,
        'https://$2/feeds/c/$1.xml?sort=New',
      ],
      [/^https?:\/\/([^/]+)\/c\/(\w+)/, 'https://$1/feeds/c/$2.xml?sort=New'],
    ],
  },
  {
    id: 'hacker-news',
    name: 'Hacker News',
    isPopular: true,
    group: 'Social',
    about: 'Stories about a topic, or everything above a number of points',
    label: 'Search words, or a number of points',
    example: '200',
    host: /^news\.ycombinator\.com$/,
    rules: [
      [/^(\d+)$/, 'https://hnrss.org/newest?points=$1'],
      [/user\?id=([\w-]+)/, 'https://hnrss.org/submitted?id=$1'],
      [/^https?:/, 'https://hnrss.org/frontpage'],
      [anything, 'https://hnrss.org/newest?q=$1'],
    ],
  },
  {
    id: 'google-trends',
    name: 'Google Trends',
    group: 'Social',
    about: 'What people in a country search for today',
    label: 'Code of the country',
    example: 'DE',
    rules: [[/^([a-z]{2})$/i, 'https://trends.google.com/trending/rss?geo=$1']],
  },
  {
    id: 'lobsters',
    name: 'Lobsters',
    group: 'Social',
    about: 'Links from developers with one tag',
    label: 'Tag',
    example: 'security',
    host: /^lobste\.rs$/,
    rules: [[/^(?:.*\/t\/)?#?([\w,+-]+)/, 'https://lobste.rs/t/$1.rss']],
  },
  {
    id: 'discourse',
    name: 'Discourse',
    group: 'Social',
    about: 'New topics in a forum or in one of its categories',
    label: 'Address of the forum or the category',
    example: 'https://meta.discourse.org',
    rules: [
      [/^(?:https?:\/\/)?([^/]+\/c\/[^\s?#]+?)\/?(?:l\/\w+)?(?:[?#].*)?$/, 'https://$1.rss'],
      [/^(?:https?:\/\/)?([^/\s]+)/, 'https://$1/latest.rss'],
    ],
  },

  // Development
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
      [/^(?:.*github\.com\/)?([\w.-]+\/[\w.-]+)\/tags/, 'https://github.com/$1/tags.atom'],
      [
        /^(?:.*github\.com\/)?([\w.-]+\/[\w.-]+)\/commits\/([^\s?#]+)/,
        'https://github.com/$1/commits/$2.atom',
      ],
      [/^(?:.*github\.com\/)?([\w.-]+\/[\w.-]+)\/commits/, 'https://github.com/$1/commits.atom'],
      [
        /^(?:.*github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/?#].*)?$/,
        'https://github.com/$1/releases.atom',
      ],
      [/^(?:.*github\.com\/)?@?([\w-]+)\/?$/, 'https://github.com/$1.atom'],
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
        /^https?:\/\/([^/]+)\/([^\s?#]+?)\/?(?:-\/.*)?$/,
        'https://$1/$2/-/tags?format=atom&sort=updated_desc',
      ],
      [/^([\w.-]+(?:\/[\w.-]+)+)$/, 'https://gitlab.com/$1/-/tags?format=atom&sort=updated_desc'],
    ],
  },
  {
    id: 'codeberg',
    name: 'Codeberg and Forgejo',
    group: 'Development',
    about: 'New releases of a project',
    label: 'owner/project or link',
    example: 'forgejo/forgejo',
    host: /^codeberg\.org$/,
    rules: [
      [/^https?:\/\/([^/]+)\/([\w.-]+\/[\w.-]+)/, 'https://$1/$2/releases.rss'],
      [/^([\w.-]+\/[\w.-]+)$/, 'https://codeberg.org/$1/releases.rss'],
    ],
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
      const name = /\/package\/((?:@[^/]+\/)?[^/?#]+)/.exec(text)?.[1] ?? text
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
    rules: [[/^(?:.*\/project\/)?([\w.-]+)/, 'https://pypi.org/rss/project/$1/releases.xml']],
  },
  {
    id: 'crates',
    name: 'crates.io',
    group: 'Development',
    about: 'New versions of a Rust crate',
    label: 'Crate',
    example: 'serde',
    host: /^crates\.io$/,
    rules: [[/^(?:.*\/crates\/)?([\w.-]+)/, 'https://static.crates.io/rss/crates/$1.xml']],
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
    rules: [[/^(?:.*\/gems\/)?([\w.-]+)/, 'https://rubygems.org/gems/$1/versions.atom']],
  },
  {
    id: 'nuget',
    name: 'NuGet',
    group: 'Development',
    about: 'New versions of a .NET package',
    label: 'Package',
    example: 'Newtonsoft.Json',
    host: /^nuget\.org$/,
    rules: [[/^(?:.*\/packages\/)?([\w.-]+)/, 'https://www.nuget.org/packages/$1/atom.xml']],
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
      [/^(jira|confluence|bitbucket|trello)$/i, 'https://$1.status.atlassian.com/history.atom'],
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
        /^https?:\/\/([^/]+)\/questions\/tagged\/([^\s/?]+)/,
        'https://$1/feeds/tag?tagnames=$2&sort=newest',
      ],
      [/^https?:\/\/([^/]+)/, 'https://$1/feeds'],
      [/^\[?([^\s\]]+)\]?$/, 'https://stackoverflow.com/feeds/tag?tagnames=$1&sort=newest'],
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
      [/(?:^#|\/t\/)([\w-]+)/, 'https://dev.to/feed/tag/$1'],
      [/^(?:https?:\/\/dev\.to\/)?@?([\w-]+)/, 'https://dev.to/feed/$1'],
    ],
  },

  // Security
  {
    id: 'cve',
    name: 'New vulnerabilities',
    isPopular: true,
    group: 'Security',
    about: 'CVE entries by severity, or for one vendor or product',
    label: 'critical, all, or a vendor',
    example: 'critical',
    rules: [
      [/^(?:critical|high)$/i, 'https://cvefeed.io/rssfeed/severity/high.xml'],
      [/^all$/i, 'https://cvefeed.io/rssfeed/latest.xml'],
      [
        anything,
        'https://news.google.com/rss/search?q=$1+(CVE+OR+vulnerability)&hl=en&gl=US&ceid=US:en',
      ],
    ],
    note: 'The list comes from cvefeed.io, vendors from a search on Google News.',
  },
  {
    id: 'mailing-lists',
    name: 'Security mailing lists',
    group: 'Security',
    about: 'oss-sec, Full Disclosure and others from seclists.org',
    label: 'Name of the list',
    example: 'oss-sec',
    host: /^seclists\.org$/,
    rules: [
      [/^full[ -]?disclosure$/i, 'https://seclists.org/rss/fulldisclosure.rss'],
      [/^oss[ -]?sec(?:urity)?$/i, 'https://seclists.org/rss/oss-sec.rss'],
      [/^nmap[ -]?(\w+)$/i, 'https://seclists.org/rss/nmap-$1.rss'],
      [/^(?:.*seclists\.org\/)?([\w-]+)/, 'https://seclists.org/rss/$1.rss'],
    ],
  },

  // Science
  {
    id: 'arxiv',
    name: 'arXiv',
    isPopular: true,
    group: 'Science',
    about: 'New papers in a field or about a topic',
    label: 'Field such as cs.AI, or search words',
    example: 'cs.CL',
    host: /^(www\.)?arxiv\.org$/,
    rules: [
      [
        // A field such as cs.AI or quant-ph. Any other single word is a search.
        /^(?:.*\/list\/)?((?:[a-z]+-)?[a-z]+\.[A-Za-z-]{2,}|cs|econ|eess|gr-qc|hep-(?:ex|lat|ph|th)|math|math-ph|nlin|nucl-(?:ex|th)|physics|q-bio|q-fin|quant-ph|stat|astro-ph|cond-mat)(?:\/.*)?$/,
        'https://rss.arxiv.org/rss/$1',
      ],
      [
        anything,
        'https://export.arxiv.org/api/query?search_query=all:%22$1%22&sortBy=submittedDate&sortOrder=descending&max_results=40',
      ],
    ],
  },
  {
    id: 'biorxiv',
    name: 'bioRxiv and medRxiv',
    group: 'Science',
    about: 'New preprints in a field of biology or medicine',
    label: 'Field, with med: in front for medRxiv',
    example: 'neuroscience',
    rules: [
      [/^med(?:rxiv)?:_*(.+)$/i, 'https://connect.medrxiv.org/medrxiv_xml.php?subject=$1'],
      [anything, 'https://connect.biorxiv.org/biorxiv_xml.php?subject=$1'],
    ],
    prepare: (text) => text.toLowerCase().replace(/ /g, '_'),
  },

  // Leisure
  {
    id: 'steam',
    name: 'Steam',
    isPopular: true,
    group: 'Leisure',
    about: 'Updates and news about a game',
    label: 'Name or link of the game',
    example: 'Factorio',
    host: /^store\.steampowered\.com$/,
    async search(text, http) {
      const feed = (id: string | number) => `https://store.steampowered.com/feeds/news/app/${id}/`
      const id = /\/app\/(\d+)/.exec(text)?.[1]
      if (id) return [{ url: feed(id), title: 'Steam' }]
      const { items } = await json<{ items?: { id: number; name: string }[] }>(
        http,
        `https://store.steampowered.com/api/storesearch/?l=english&cc=US&term=${encode(text)}`,
      )
      return (items ?? []).slice(0, 8).map(({ id, name }) => ({ url: feed(id), title: name }))
    },
  },
  {
    id: 'letterboxd',
    name: 'Letterboxd',
    group: 'Leisure',
    about: 'Films someone watched and reviewed',
    label: 'Name',
    example: 'davidehrlich',
    host: /^letterboxd\.com$/,
    rules: [[/^(?:.*letterboxd\.com\/)?@?(\w+)/, 'https://letterboxd.com/$1/rss/']],
  },
  {
    id: 'flickr',
    name: 'Flickr',
    group: 'Leisure',
    about: 'New photos with a tag',
    label: 'Tag',
    example: 'airship',
    rules: [
      [
        /^#?([\w ,-]+)$/,
        'https://www.flickr.com/services/feeds/photos_public.gne?format=atom&tags=$1',
      ],
    ],
  },
  {
    id: 'shares',
    name: 'News about shares',
    group: 'Leisure',
    about: 'Headlines about one or more companies on the stock exchange',
    label: 'Symbols',
    example: 'AAPL, SAP.DE',
    rules: [
      [
        /^([\w.^=-]+(?:[ ,]+[\w.^=-]+)*)$/,
        'https://feeds.finance.yahoo.com/rss/2.0/headline?s=$1&region=US&lang=en-US',
      ],
    ],
    prepare: (text) => text.toUpperCase().replace(/[ ,]+/g, ','),
    note: 'From Yahoo Finance.',
  },
]

const countries: Record<string, string> = { en: 'US', de: 'DE', fr: 'FR', es: 'ES' }

function fill(address: string, match: RegExpExecArray, language: string): string {
  const [, query = ''] = address.split('?')
  return address
    .replaceAll('$language', language)
    .replaceAll('$country', countries[language] ?? 'US')
    .replace(/\$(\d)/g, (mark, group) => {
      const value = (match[Number(group)] ?? '').trim()
      return query.includes(mark) ? encode(safelyDecoded(value)) : value.replace(/\s/g, '%20')
    })
}

const safelyDecoded = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The address for what someone typed at a service. */
export function addressAt(
  { rules = [], prepare = (text) => text }: FeedSource,
  text: string,
  language = 'en',
): string | undefined {
  for (const [pattern, address] of rules) {
    const match = pattern.exec(prepare(text.trim()))
    if (match) return fill(address, match, language)
  }
  return undefined
}

/** The address that is written somewhere in a page of the service. */
export function addressInside({ inside }: FeedSource, page: string): string | undefined {
  const match = inside?.[0].exec(page)
  return inside && match ? fill(inside[1], match, 'en') : undefined
}

/** The service a pasted link belongs to. */
export function sourceOf(url: string): FeedSource | undefined {
  const { hostname, pathname } = new URL(url)
  const host = hostname.replace(/^www\./, '')
  return pathname.length > 1 || /\.(substack|tumblr)\.com$/.test(host)
    ? sources.find((source) => source.host?.test(host))
    : undefined
}

/** The service behind a short form such as r/linux or @name@server. */
export const sourceOfShort = (text: string) => sources.find(({ short }) => short?.test(text.trim()))
