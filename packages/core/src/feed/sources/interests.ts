import { encode, type FeedSource, json } from './types.ts'

const paper =
  'https://export.arxiv.org/api/query?search_query=all:%22$1%22&sortBy=submittedDate&sortOrder=descending&max_results=40'

/** Security, science and leisure. */
export const interests: FeedSource[] = [
  {
    id: 'cve',
    name: 'New vulnerabilities',
    isPopular: true,
    group: 'Security',
    about: 'High and critical CVE entries, or news about one vendor or product',
    label: 'high, all, or a vendor',
    example: 'high',
    rules: [
      [/^(?:critical|high)$/i, 'https://cvefeed.io/rssfeed/severity/high.xml'],
      [/^all$/i, 'https://cvefeed.io/rssfeed/latest.xml'],
      [
        // A link is opened as it is, and there is no list for the lower severities.
        /^(?!https?:\/\/|(?:medium|low)$)(.+)$/is,
        'https://news.google.com/rss/search?q=$1+(CVE+OR+vulnerability)&hl=en&gl=US&ceid=US:en',
      ],
    ],
    note: 'The list comes from cvefeed.io and holds only the newest 25 entries, so some can be missed when many appear at once. Vendors come from a search on Google News.',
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
      [/^(?:oss|open source)[ -]?sec(?:urity)?$/i, 'https://seclists.org/rss/oss-sec.rss'],
      [/^nmap[ -]?(dev|announce)/, 'https://seclists.org/rss/nmap-$1.rss'],
      [/^pen(?:etration)?[ -]?test/, 'https://seclists.org/rss/pen-test.rss'],
      [/^(daily|secure) (dave|coding)$/, 'https://seclists.org/rss/$1$2.rss'],
      [/^(\w+) (\w+)$/, 'https://seclists.org/rss/$1-$2.rss'],
      [/^(?:.*seclists\.org\/)?([\w-]+)/, 'https://seclists.org/rss/$1.rss'],
    ],
    prepare: (text) => text.toLowerCase(),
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
        // A field such as cs.AI or quant-ph, or several with a plus. Any other single word is a search.
        /^(?:.*\/(?:list|archive|rss|atom)\/)?((?:(?:astro-ph|cond-mat|cs|econ|eess|math|nlin|physics|q-bio|q-fin|stat)(?:\.[A-Za-z-]{2,})?|gr-qc|hep-(?:ex|lat|ph|th)|math-ph|nucl-(?:ex|th)|quant-ph)(?:\+[a-z-]+(?:\.[A-Za-z-]{2,})?)*)(?:[/?#].*)?$/,
        'https://rss.arxiv.org/rss/$1',
      ],
      [/arxiv\.org\/search\b.*?[?&]query=(?:%22)?([^&#]+?)(?:%22)?(?:[&#]|$)/, paper],
      // Links to a paper or a person are no search words.
      [/^(?!https?:\/\/|(?:[\w-]+\.)?arxiv\.org(?:\/|$))(.+)$/s, paper],
    ],
    // The search page writes spaces as plus signs.
    prepare: (text) => (/arxiv\.org\/search\b/.test(text) ? text.replaceAll('+', ' ') : text),
  },
  {
    id: 'biorxiv',
    name: 'bioRxiv and medRxiv',
    group: 'Science',
    about: 'New preprints in a field of biology or medicine',
    label: 'Field, with med: in front for medRxiv',
    example: 'neuroscience',
    host: /(^|\.)(bio|med)rxiv\.org$/,
    rules: [
      [
        /medrxiv\.org\/(?:collection\/|.*[?&]subject=)([^/?#&]+)/,
        'https://connect.medrxiv.org/medrxiv_xml.php?subject=$1',
      ],
      [
        /biorxiv\.org\/(?:collection\/|.*[?&]subject=)([^/?#&]+)/,
        'https://connect.biorxiv.org/biorxiv_xml.php?subject=$1',
      ],
      [/^med(?:rxiv)?:_*([^/]+)$/, 'https://connect.medrxiv.org/medrxiv_xml.php?subject=$1'],
      [/^([^/]+)$/, 'https://connect.biorxiv.org/biorxiv_xml.php?subject=$1'],
    ],
    // Several fields are joined with a plus, which means the same as a space in an address.
    prepare: (text) =>
      text
        .toLowerCase()
        .replace('hiv/aids', 'hiv_aids')
        .replace(/[ -]+/g, '_')
        .replace(/_*\+_*/g, ' '),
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
      const id = /\/(?:app|games)\/(\d+)/.exec(text)?.[1]
      if (id) {
        // The title stays as the name of the feed. Steam sometimes answers under the number of another edition.
        const found = await json<Record<string, { data?: { name?: string } }> | null>(
          http,
          `https://store.steampowered.com/api/appdetails?appids=${id}&filters=basic&l=english&cc=US`,
        ).catch(() => null)
        const name = Object.values(found ?? {})[0]?.data?.name
        return [{ url: feed(id), title: name ?? `Steam ${id}` }]
      }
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
    label: 'Username or link',
    example: 'davidehrlich',
    host: /^letterboxd\.com$/,
    rules: [
      [
        /^(?:(?:https?:\/\/)?(?:[\w-]+\.)?letterboxd\.com\/|@)?(\w+)(?:[/?#].*)?$/i,
        'https://letterboxd.com/$1/rss/',
      ],
    ],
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
        /^#?([^/]+)$/,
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
      // Everything is in capitals here, also a pasted link.
      [
        /\/QUOTE\/([^/?#]+)/,
        'https://feeds.finance.yahoo.com/rss/2.0/headline?s=$1&region=US&lang=en-US',
      ],
      [
        /^([\w.^=-]+(?:[ ,]+[\w.^=-]+)*)$/,
        'https://feeds.finance.yahoo.com/rss/2.0/headline?s=$1&region=US&lang=en-US',
      ],
    ],
    // Yahoo writes BRK.B as BRK-B. Its endings for other exchanges, such as .L or .DE, stay.
    prepare: (text) =>
      text
        .toUpperCase()
        .replace(/[ ,]+/g, ',')
        .replace(/\.(?=[AB](?:,|$))/g, '-'),
    note: 'From Yahoo Finance.',
  },
]
