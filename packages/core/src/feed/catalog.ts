/** In the order in which they are offered: first what most people read. */
export const topics = [
  'World',
  'Business',
  'Science',
  'Technology',
  'Culture',
  'Sport',
  'Climate',
  'Space',
  'Design',
  'AI',
  'Development',
  'Security',
  'Threat intelligence',
] as const
export const languages = ['en', 'de', 'fr', 'es'] as const

export interface CatalogFeed {
  title: string
  url: string
  topic: (typeof topics)[number]
  language: (typeof languages)[number]
  about: string
  /** About how many articles it sends each day, when that is a lot. */
  perDay?: number
}

const list = (
  topic: CatalogFeed['topic'],
  language: CatalogFeed['language'],
  feeds: [title: string, url: string, about: string, perDay?: number][],
) =>
  feeds.map(
    ([title, url, about, perDay]): CatalogFeed => ({ title, url, topic, language, about, perDay }),
  )

/** A hand-picked start. `pnpm check:catalog` visits every address, so dead feeds get noticed. */
export const catalog: CatalogFeed[] = [
  ...list('World', 'en', [
    [
      'BBC News',
      'https://feeds.bbci.co.uk/news/world/rss.xml',
      'World news from the British public broadcaster',
      20,
    ],
    ['The Guardian', 'https://www.theguardian.com/world/rss', 'World news and analysis', 30],
    ['NPR', 'https://feeds.npr.org/1004/rss.xml', 'World news from US public radio'],
    [
      'Al Jazeera',
      'https://www.aljazeera.com/xml/rss/all.xml',
      'News with a focus on the Middle East and the Global South',
      50,
    ],
    ['Deutsche Welle', 'https://rss.dw.com/rdf/rss-en-all', 'German view of the world, in English'],
    ['France 24', 'https://www.france24.com/en/rss', 'International news from Paris', 30],
  ]),
  ...list('World', 'de', [
    ['tagesschau', 'https://www.tagesschau.de/index~rss2.xml', 'Nachrichten der ARD', 50],
    [
      'ZEIT ONLINE',
      'https://newsfeed.zeit.de/index',
      'Nachrichten, Hintergründe und Debatten',
      150,
    ],
    ['DER SPIEGEL', 'https://www.spiegel.de/schlagzeilen/index.rss', 'Schlagzeilen', 50],
    [
      'Deutschlandfunk',
      'https://www.deutschlandfunk.de/nachrichten-100.rss',
      'Nachrichten des öffentlichen Radios',
    ],
    ['Süddeutsche Zeitung', 'https://rss.sueddeutsche.de/rss/Topthemen', 'Top-Themen'],
  ]),
  ...list('World', 'fr', [
    ['Le Monde', 'https://www.lemonde.fr/rss/une.xml', "À la une de l'actualité"],
    ['France Info', 'https://www.franceinfo.fr/titres.rss', "L'actualité en continu", 30],
  ]),
  ...list('World', 'es', [
    ['El País', 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada', 'Portada', 80],
    ['BBC Mundo', 'https://feeds.bbci.co.uk/mundo/rss.xml', 'Noticias de la BBC en español'],
  ]),
  ...list('Technology', 'en', [
    ['Ars Technica', 'https://feeds.arstechnica.com/arstechnica/index', 'Technology news in depth'],
    ['The Verge', 'https://www.theverge.com/rss/index.xml', 'Technology and how it changes life'],
    ['Hacker News', 'https://news.ycombinator.com/rss', 'What programmers read today'],
    ['TechCrunch', 'https://techcrunch.com/feed/', 'Start-ups and venture capital'],
    ['404 Media', 'https://www.404media.co/rss/', 'Independent technology journalism'],
    ['MIT Technology Review', 'https://www.technologyreview.com/feed/', 'New technology explained'],
  ]),
  ...list('Technology', 'de', [
    ['heise online', 'https://www.heise.de/rss/heise-atom.xml', 'IT-Nachrichten', 30],
    ['Golem.de', 'https://rss.golem.de/rss.php?feed=ATOM1.0', 'IT-News für Profis', 30],
    ['netzpolitik.org', 'https://netzpolitik.org/feed/', 'Digitale Freiheitsrechte'],
    ['t3n', 'https://t3n.de/rss.xml', 'Digitale Wirtschaft'],
  ]),
  ...list('Security', 'en', [
    ['Krebs on Security', 'https://krebsonsecurity.com/feed/', 'Investigations into cybercrime'],
    ['Schneier on Security', 'https://www.schneier.com/feed/atom/', 'Security and society'],
    ['BleepingComputer', 'https://www.bleepingcomputer.com/feed/', 'Breaches, malware and patches'],
    ['The Hacker News', 'https://feeds.feedburner.com/TheHackersNews', 'Daily security news'],
    [
      'CISA Advisories',
      'https://www.cisa.gov/cybersecurity-advisories/all.xml',
      'Official warnings of the US agency',
    ],
    ['Google Project Zero', 'https://projectzero.google/feed.xml', 'Deep vulnerability research'],
    ['The Record', 'https://therecord.media/feed', 'Reporting on cybercrime and espionage'],
    ['SecurityWeek', 'https://www.securityweek.com/feed/', 'News for security teams'],
    ['Dark Reading', 'https://www.darkreading.com/rss.xml', 'News for security teams'],
    ['OpenSSF', 'https://openssf.org/feed/', 'Security of open source software'],
  ]),
  ...list('Threat intelligence', 'en', [
    [
      'SANS Internet Storm Center',
      'https://isc.sans.edu/rssfeed_full.xml',
      'Daily notes on what is being attacked right now',
    ],
    [
      'oss-security',
      'https://seclists.org/rss/oss-sec.rss',
      'Where flaws in open source are announced first',
    ],
    ['New CVEs', 'https://cvefeed.io/rssfeed/latest.xml', 'The newest entries', 150],
    [
      'Zero Day Initiative',
      'https://www.zerodayinitiative.com/rss/published/',
      'Advisories for flaws bought from researchers',
    ],
    [
      'Google Threat Intelligence',
      'https://cloudblog.withgoogle.com/topics/threat-intelligence/rss/',
      'Campaigns seen by Google and Mandiant',
    ],
    [
      'Microsoft Security',
      'https://www.microsoft.com/en-us/security/blog/feed/',
      'Campaigns seen by Microsoft',
    ],
    ['Cisco Talos', 'https://blog.talosintelligence.com/rss/', 'Malware and flaws, analysed'],
    [
      'Unit 42',
      'https://unit42.paloaltonetworks.com/feed/',
      'Threat research of Palo Alto Networks',
    ],
    ['Securelist', 'https://securelist.com/feed/', 'Threat research of Kaspersky'],
    ['SentinelLABS', 'https://www.sentinelone.com/labs/feed/', 'Threat research of SentinelOne'],
    [
      'Check Point Research',
      'https://research.checkpoint.com/feed/',
      'Threat research and a weekly overview',
    ],
    [
      'The DFIR Report',
      'https://thedfirreport.com/feed/',
      'Real intrusions, step by step from the first click',
    ],
    ['GreyNoise', 'https://www.greynoise.io/blog/rss.xml', 'What scanners look for this week'],
    [
      'Socket',
      'https://socket.dev/api/blog/feed.atom',
      'Malicious packages on npm, PyPI and others',
    ],
    ['Aikido', 'https://www.aikido.dev/blog/rss.xml', 'Attacks on software supply chains'],
    [
      'Kubernetes CVEs',
      'https://kubernetes.io/docs/reference/issues-security/official-cve-feed/feed.xml',
      'The official list',
    ],
    ['Debian Security', 'https://www.debian.org/security/dsa', 'Security updates for Debian'],
    [
      'Ubuntu Security',
      'https://ubuntu.com/security/notices/rss.xml',
      'Security updates for Ubuntu',
    ],
    [
      'NCSC',
      'https://www.ncsc.gov.uk/api/1/services/v1/all-rss-feed.xml',
      'Warnings and advice of the British agency',
    ],
  ]),
  ...list('Threat intelligence', 'de', [
    [
      'BSI Warnungen',
      'https://wid.cert-bund.de/content/public/securityAdvisory/rss',
      'Meldungen des Bundesamts',
    ],
  ]),
  ...list('Threat intelligence', 'fr', [
    ['CERT-FR', 'https://cert.cyber.gouv.fr/feed/', 'Alertes et avis officiels'],
  ]),
  ...list('Security', 'de', [
    [
      'heise Security',
      'https://www.heise.de/security/feed.xml',
      'Sicherheitslücken und Hintergründe',
    ],
  ]),
  ...list('Science', 'en', [
    [
      'Quanta Magazine',
      'https://www.quantamagazine.org/feed/',
      'Mathematics, physics and biology, told well',
    ],
    ['Nature', 'https://www.nature.com/nature.rss', 'Research and news'],
    ['New Scientist', 'https://www.newscientist.com/feed/', 'Science news'],
    ['Phys.org', 'https://phys.org/rss-feed/', 'New research every day', 30],
  ]),
  ...list('Science', 'de', [
    [
      'Spektrum der Wissenschaft',
      'https://www.spektrum.de/alias/rss/spektrum-de-rss-feed/996406',
      'Aktuelles aus der Forschung',
    ],
    ['scinexx', 'https://www.scinexx.de/feed/', 'Das Wissensmagazin'],
  ]),
  ...list('Business', 'en', [
    [
      'Financial Times',
      'https://www.ft.com/rss/home/international',
      'Headlines from the business daily',
    ],
    [
      'The Economist',
      'https://www.economist.com/finance-and-economics/rss.xml',
      'Finance and economics',
    ],
    ['CNBC', 'https://www.cnbc.com/id/100003114/device/rss/rss.html', 'Markets and companies'],
  ]),
  ...list('Business', 'de', [
    [
      'Handelsblatt',
      'https://feeds.cms.handelsblatt.com/schlagzeilen',
      'Schlagzeilen aus der Wirtschaft',
      50,
    ],
    ['manager magazin', 'https://www.manager-magazin.de/news/index.rss', 'Unternehmen und Köpfe'],
  ]),
  ...list('Design', 'en', [
    ['Dezeen', 'https://www.dezeen.com/feed/', 'Architecture and design'],
    ['Colossal', 'https://www.thisiscolossal.com/feed/', 'Art and visual culture'],
    [
      'It’s Nice That',
      'https://feeds2.feedburner.com/itsnicethat/SlXC',
      'Creative work worth seeing',
    ],
    ['Smashing Magazine', 'https://www.smashingmagazine.com/feed/', 'Design for the web'],
  ]),
  ...list('Development', 'en', [
    ['Lobsters', 'https://lobste.rs/rss', 'Links about computing'],
    ['GitHub Blog', 'https://blog.github.com/feed/', 'Product and engineering'],
    ['Cloudflare Blog', 'https://blog.cloudflare.com/rss/', 'Networks and performance'],
    ['CSS-Tricks', 'https://css-tricks.com/feed/', 'Front-end techniques'],
    ['Julia Evans', 'https://jvns.ca/atom.xml', 'How computers work, explained with joy'],
    ['LWN.net', 'https://lwn.net/headlines/rss', 'Linux and free software'],
    ['Rust Blog', 'https://blog.rust-lang.org/feed.xml', 'News from the Rust project'],
  ]),
  ...list('AI', 'en', [
    [
      'Simon Willison',
      'https://simonwillison.net/atom/everything/',
      'Daily notes on language models',
    ],
    ['OpenAI', 'https://openai.com/news/rss.xml', 'News from OpenAI'],
    ['Google DeepMind', 'https://deepmind.google/blog/rss.xml', 'Research and products'],
    ['Hugging Face', 'https://huggingface.co/blog/feed.xml', 'Open models and tools'],
    ['Import AI', 'https://jack-clark.net/feed/', 'Weekly research newsletter'],
  ]),
  ...list('Culture', 'en', [
    ['Pitchfork', 'https://pitchfork.com/feed/feed-news/rss', 'Music news'],
    ['Aeon', 'https://aeon.co/feed.rss', 'Long essays on ideas'],
    ['xkcd', 'https://xkcd.com/atom.xml', 'A comic of romance, sarcasm, math and language'],
    ['Open Culture', 'https://www.openculture.com/feed', 'Free cultural and educational media'],
  ]),
  ...list('Culture', 'de', [
    ['Perlentaucher', 'https://www.perlentaucher.de/index.rss', 'Feuilletons, Bücher und Debatten'],
    [
      'Deutschlandfunk Kultur',
      'https://www.deutschlandfunkkultur.de/kulturnachrichten-100.rss',
      'Kulturnachrichten',
    ],
  ]),
  ...list('Sport', 'en', [
    ['BBC Sport', 'https://feeds.bbci.co.uk/sport/rss.xml', 'All sports', 30],
    [
      'The Guardian Football',
      'https://www.theguardian.com/football/rss',
      'Football news and opinion',
    ],
  ]),
  ...list('Sport', 'de', [
    ['kicker', 'https://newsfeed.kicker.de/news/aktuell', 'Fußball und mehr'],
    ['Sportschau', 'https://www.sportschau.de/index~rss2.xml', 'Sportnachrichten der ARD'],
  ]),
  ...list('Space', 'en', [
    ['NASA', 'https://www.nasa.gov/feed/', 'News from the US space agency'],
    ['SpaceNews', 'https://spacenews.com/feed/', 'The space industry'],
    [
      'ESA',
      'https://www.esa.int/rss/latest-news-homepage.rss',
      'News from the European space agency',
    ],
    [
      'Astronomy Picture of the Day',
      'https://apod.com/feed.rss',
      'One picture of the universe every day',
    ],
  ]),
  ...list('Climate', 'en', [
    ['Carbon Brief', 'https://www.carbonbrief.org/feed', 'Climate science and policy'],
    ['Grist', 'https://grist.org/feed/', 'Climate, justice and solutions'],
    ['Yale Environment 360', 'https://e360.yale.edu/feed.xml', 'Environment reports and opinion'],
  ]),
  ...list('Climate', 'de', [
    [
      'klimareporter°',
      'https://klimareporter.de/?format=feed&type=rss',
      'Klimapolitik und Energiewende',
    ],
  ]),
]
