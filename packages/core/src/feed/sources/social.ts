import { pageMark } from '../page.ts'
import type { FeedSource } from './types.ts'

/** People, communities and forums. */
export const social: FeedSource[] = [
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
      // The domain of a handle may differ from the address of the server, so its domain is asked for the profile.
      // People who are signed in see the same handle in the address of someone from another server.
      [
        /^(?:(?:https?:\/\/)?[^/]+\/)?@?([\w.-]+)@([\w-]+\.[\w.-]+)\/?(?:[?#].*)?$/,
        'https://$2/.well-known/webfinger?resource=acct:$1@$2',
      ],
      [/^#([\p{L}\p{M}\p{N}_·・\u200c]+)$/u, 'https://mastodon.social/tags/$1.rss'],
      [/^https?:\/\/([^/]+)\/@([\w.-]+)\/?$/, 'https://$1/@$2.rss'],
      [/^https?:\/\/([^/]+)\/tags\/([^/?#.]+)/, 'https://$1/tags/$2.rss'],
    ],
    // Only the answer about a handle starts with a bracket. Other pages name people who were not asked for.
    inside: [/^\s*\{.*?"(https:\/\/[^"/]+\/@[^"/]+)"/s, '$1.rss'],
  },
  {
    id: 'telegram',
    name: 'Telegram channels',
    isPopular: true,
    group: 'Social',
    about: 'The posts of a public channel, without an account',
    label: '@channel or link',
    example: '@telegram',
    host: /^((\w{4,}\.)?t\.me|telegram\.(me|dog))$/,
    rules: [
      [
        /^(?:https?:\/\/)?(?:t\.me|telegram\.(?:me|dog))\/(?:s\/)?(?![+]|joinchat)(\w{4,})/,
        `https://t.me/s/$1${pageMark}`,
      ],
      [/^(?:https?:\/\/)?(\w{4,})\.t\.me(?:[/?#]|$)/, `https://t.me/s/$1${pageMark}`],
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
      // Feeds and lists that a person made have no feed here. Their link must not lead to that person.
      [/profile\/([^/?#]+)(?!.*\/(?:feed|lists)\/)/, 'https://bsky.app/profile/$1/rss'],
      [/^@?([\w-]+(?:\.[\w-]+)+)$/, 'https://bsky.app/profile/$1/rss'],
      [/^@?([\w-]+)$/, 'https://bsky.app/profile/$1.bsky.social/rss'],
    ],
    // Names copied from the app can have invisible marks for the direction of writing around them.
    prepare: (text) => text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ''),
    refused: 'This person shows their posts only to people who are signed in at Bluesky.',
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
        /^(?:!|(?:https?:\/\/[^/]+\/)?c\/)?(\w+)@([\w-]+\.[\w.-]+)(?:[/?#].*)?$/,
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
      // The feeds have the same names as the pages of Hacker News.
      [
        /^(?:https?:\/\/)?news\.ycombinator\.com\/((?:submitted|threads|favorites|item)\?id=[\w-]+|(?:newest|newcomments|ask|show|jobs|best|active)\b)/,
        'https://hnrss.org/$1',
      ],
      [
        /^(?:https?:\/\/)?news\.ycombinator\.com\/?(?:(?:news|front)?(?:[?#].*)?)?$/,
        'https://hnrss.org/frontpage',
      ],
      // Any other link is read as it is, such as a feed of hnrss.org.
      [/^(?!https?:|news\.ycombinator\.com)(.+)$/s, 'https://hnrss.org/newest?q=$1'],
    ],
    note: 'Several words are searched as one phrase in the title. Write OR between words to find any of them.',
  },
  {
    id: 'google-trends',
    name: 'Google Trends',
    group: 'Social',
    about: 'What people in a country search for today',
    label: 'Code of the country, or of a state such as US-NY',
    example: 'DE',
    host: /^trends\.google\.com$/,
    rules: [
      [
        /^(?:.*\/TRENDING.*[?&]GEO=)?([A-Z]{2}(?:-[A-Z\d]{1,3})?)(?:[&#].*)?$/,
        'https://trends.google.com/trending/rss?geo=$1',
      ],
    ],
    // Google knows the United Kingdom only by its official code.
    prepare: (text) => text.toUpperCase().replace(/^UK$/, 'GB'),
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
]
