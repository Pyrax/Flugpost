import { anything, encode, type FeedSource, json } from './types.ts'

/** News and blogs. */
export const news: FeedSource[] = [
  {
    id: 'google-news',
    name: 'Google News',
    isPopular: true,
    group: 'News and blogs',
    about: 'Everything the press writes about a company, a place or a topic',
    label: 'Search words',
    example: 'night trains',
    host: /^news\.google\.com$/,
    rules: [
      // The front page, with the language and the country in its address.
      [
        /^(?:https?:\/\/)?news\.google\.com\/?(?:home)?\/?(\?[^#]*)?(?:#.*)?$/i,
        'https://news.google.com/rss$1',
      ],
      // Every search and topic there has its feed at the same address behind /rss.
      [
        /^(?:https?:\/\/)?news\.google\.com\/(?:rss\/)?((?:search|topics|publications|stories|headlines)\b[^#]*)/i,
        'https://news.google.com/rss/$1',
      ],
      [
        /^(?!https?:\/\/)(.+)$/is,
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
    rules: [
      [
        anything,
        'https://www.bing.com/news/search?q=$1&format=rss&setmkt=$language-$country&cc=$country&setlang=$language',
      ],
    ],
    // A copied link of a search has the words in it.
    prepare: (text) =>
      /\bbing\.com\/\S*[?&]q=([^&#]+)/i.exec(text)?.[1]?.replaceAll('+', ' ') ?? text,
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
    // The name of a writer is not always the name of the newsletter. The page of the writer names it.
    inside: [
      /primaryPublication\\?":\{[^{}]*?\\?"subdomain\\?":\\?"([\w-]+)/,
      'https://$1.substack.com/feed',
    ],
    rules: [
      // The feed of one section or of a podcast.
      [/^(?:https?:\/\/)?([^/\s]+\/feed[/?]\S+)/, 'https://$1'],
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
      [/^#([^/?#]+)$/, 'https://medium.com/feed/tag/$1'],
      [/medium\.com\/(?:feed\/)?(?:tag|topic)\/([^/?#]+)/, 'https://medium.com/feed/tag/$1'],
      [/(@[\w.-]+)/, 'https://medium.com/feed/$1'],
      [/medium\.com\/(?:feed\/)?([\w-]+\/tagged\/[^/?#]+)/, 'https://medium.com/feed/$1'],
      [
        /^(?:(?:https?:\/\/)?(?:www\.)?medium\.com\/)?([\w-]+)\/?(?:[?#].*)?$/,
        'https://medium.com/feed/$1',
      ],
      // A story or another page of a publication. Medium only lets browsers read the page itself.
      [
        /^(?:https?:\/\/)?(?:www\.)?medium\.com\/(?!(?:feed|m|me|p|u)\/)([\w-]+)\//,
        'https://medium.com/feed/$1',
      ],
      // Writers with an address of their own, such as name.medium.com or a whole website.
      [/^(?:https?:\/\/)?((?!(?:www\.)?medium\.com)[\w-]+(?:\.[\w-]+)+)/, 'https://$1/feed'],
    ],
    // Medium writes the topic Machine Learning as machine-learning.
    prepare: (text) =>
      text.startsWith('#') ? `#${text.slice(1).trim().toLowerCase().replace(/\s+/g, '-')}` : text,
  },
  {
    id: 'wordpress',
    name: 'WordPress',
    group: 'News and blogs',
    about: 'Every WordPress site has a feed, also for one category or one author',
    label: 'Address of the site, a category or an author',
    example: 'https://wordpress.org/news/',
    rules: [
      // A search, and a category or an author on a site that has no names in its addresses.
      [/^(https?:\/\/[^\s?#]+\?(?:[^\s#]*&)?(?:s|cat|tag|author)=[^\s&#]+)/i, '$1&feed=rss2'],
      [/^(?:feed:)?(https?:\/\/[^\s?#]+?)\/?(?:[?#].*)?$/i, '$1/feed/'],
      [/^(?:feed:\/\/)?([^\s?#]+?)\/?(?:[?#].*)?$/i, 'https://$1/feed/'],
    ],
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
      // Blogs with an address of their own.
      [/^(?:https?:\/\/)?((?!(?:[\w-]+\.)*tumblr\.com)[\w-]+(?:\.[\w-]+)+)/, 'https://$1/rss'],
      [/^@?([\w-]+)\/?$/, 'https://$1.tumblr.com/rss'],
    ],
    note: 'Some blogs are only shown to people with a Tumblr account. Flugpost cannot read those.',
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
        // Chinese and Serbian have the script in the address, such as /zh-cn/ instead of /wiki/.
        /^(?:https?:\/\/)?([\w-]+)(?:\.m)?\.wikipedia\.org\/(?:wiki|[a-z]+-[a-z]+)\/([^?#]+)/i,
        'https://$1.wikipedia.org/w/index.php?title=$2&action=history&feed=atom&limit=50',
      ],
      [
        /^(?:https?:\/\/)?([\w-]+)(?:\.m)?\.wikipedia\.org\/w\/index\.php\?(?:[^#]*&)?title=([^&#]+)/i,
        'https://$1.wikipedia.org/w/index.php?title=$2&action=history&feed=atom&limit=50',
      ],
    ],
    // Its feed answers for any title, also without an article or for one that only leads to another.
    async search(text, http, language = 'en') {
      const site = `https://${language}.wikipedia.org/w`
      const [, titles = []] = await json<[string, string[]?]>(
        http,
        `${site}/api.php?action=opensearch&format=json&redirects=resolve&limit=8&search=${encode(text)}`,
      )
      return titles.map((title) => ({
        url: `${site}/index.php?title=${encode(title)}&action=history&feed=atom&limit=50`,
        title,
      }))
    },
  },
  {
    id: 'openrss',
    name: 'Open RSS',
    group: 'News and blogs',
    about: 'Makes feeds for many websites that have none',
    label: 'Address of the page',
    example: 'https://www.reuters.com/world',
    rules: [[/^(?:https?:\/\/)?(?:www\.)?([^\s]+)/, 'https://openrss.org/$1']],
    note: 'A free service of a non-profit. It sees which pages you follow. Some websites have no feed there yet, and you can ask for one on openrss.org.',
  },
  {
    id: 'rsshub',
    name: 'RSSHub',
    group: 'News and blogs',
    about: 'Thousands of ready-made feeds for sites without one, such as Telegram channels',
    label: 'Route, or the address on your own RSSHub',
    example: '/telegram/channel/durov',
    rules: [
      [/^(https?:\/\/.+)/, '$1'],
      [/^\/?(.+)/, 'https://rsshub.app/$1'],
    ],
    note: 'Routes are listed on docs.rsshub.app. The public server is often busy. A server of your own is more reliable. If it has an access key, add ?key= and the key to the address.',
  },
]
