import { anything, encode, type FeedSource, json } from './types.ts'

/** Security, science and leisure. */
export const interests: FeedSource[] = [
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
