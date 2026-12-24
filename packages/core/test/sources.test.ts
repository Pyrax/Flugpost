import { expect, test } from 'vitest'
import { discover, findAt } from '../src/feed/discover.ts'
import { parseFeed } from '../src/feed/parse.ts'
import { addressAt, sources } from '../src/feed/sources.ts'
import type { Http } from '../src/http.ts'

const sourceOf = (id: string) => {
  const source = sources.find((entry) => entry.id === id)
  if (!source) throw new Error(`There is no source ${id}.`)
  return source
}

/** Answers from a list of pages, and with 404 for all others. */
const web = (pages: Record<string, string | number>) => {
  const asked: string[] = []
  const http = (async (url: string) => {
    asked.push(url)
    const page = pages[url] ?? 404
    const status = typeof page === 'number' ? page : 200
    return {
      ok: status === 200,
      status,
      url,
      text: typeof page === 'string' ? page : '',
      headers: new Headers(),
    }
  }) as unknown as Http
  return { http, asked }
}

const rss = (title: string, items = '<item><title>One</title><guid>1</guid></item>', more = '') =>
  `<rss version="2.0" xmlns:slash="http://purl.org/rss/1.0/modules/slash/"${more}><channel><title>${title}</title>${items}</channel></rss>`

const cases: Record<string, Record<string, string | undefined>> = {
  youtube: {
    '@veritasium': 'https://www.youtube.com/@veritasium',
    'https://www.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA/videos':
      'https://www.youtube.com/feeds/videos.xml?channel_id=UCHnyfMqiRRG1u-2MsSQLbXA',
    'https://www.youtube.com/watch?v=abc': undefined,
  },
  'google-news': {
    'Züge & Nacht':
      'https://news.google.com/rss/search?q=Z%C3%BCge%20%26%20Nacht&hl=de&gl=DE&ceid=DE:de',
    'https://news.google.com/search?q=night+trains&hl=en-US&gl=US&ceid=US%3Aen':
      'https://news.google.com/rss/search?q=night+trains&hl=en-US&gl=US&ceid=US%3Aen',
    'https://news.google.com/topics/CAAq?hl=de': 'https://news.google.com/rss/topics/CAAq?hl=de',
  },
  'bing-news': {
    'https://www.bing.com/news/search?q=night+trains&FORM=HDRSC7':
      'https://www.bing.com/news/search?q=night%20trains&format=rss&setmkt=de-DE&cc=DE&setlang=de',
  },
  substack: {
    'https://open.substack.com/pub/ada/p/one': 'https://ada.substack.com/feed',
    'https://substack.com/@ada': 'https://ada.substack.com/feed',
    'https://ada.substack.com/feed/podcast/1.rss': 'https://ada.substack.com/feed/podcast/1.rss',
  },
  medium: {
    '#Machine Learning': 'https://medium.com/feed/tag/machine-learning',
    'https://medium.com/@ada/a-story-1a2b#4c5d': 'https://medium.com/feed/@ada',
    'https://medium.com/netflix-techblog/a-story-1a2b': 'https://medium.com/feed/netflix-techblog',
    'https://medium.com/netflix-techblog/tagged/data':
      'https://medium.com/feed/netflix-techblog/tagged/data',
  },
  wordpress: {
    'http://192.168.1.4:8080/blog/': 'http://192.168.1.4:8080/blog/feed/',
    'feed://example.com': 'https://example.com/feed/',
    'https://example.com/?s=night+trains&x=1': 'https://example.com/?s=night+trains&feed=rss2',
  },
  tumblr: {
    'https://ada.tumblr.com/post/123/one': 'https://ada.tumblr.com/rss',
    'https://blog.example.com/post/1': 'https://blog.example.com/rss',
    'Two words': undefined,
  },
  wikipedia: {
    'Fliegendes Schiff': undefined,
    'en.wikipedia.org/wiki/AC/DC':
      'https://en.wikipedia.org/w/index.php?title=AC%2FDC&action=history&feed=atom&limit=50',
    'https://en.wikipedia.org/w/index.php?title=Airship&oldid=123':
      'https://en.wikipedia.org/w/index.php?title=Airship&action=history&feed=atom&limit=50',
    'https://zh-yue.wikipedia.org/zh-hk/A':
      'https://zh-yue.wikipedia.org/w/index.php?title=A&action=history&feed=atom&limit=50',
  },
  reddit: {
    'r/linux': 'https://www.reddit.com/r/linux/.rss',
    'night trains': 'https://www.reddit.com/search.rss?q=night%20trains&sort=new',
    'https://www.reddit.com/r/linux/top/?t=week': 'https://www.reddit.com/r/linux/top/.rss?t=week',
  },
  mastodon: {
    '#Zürich': 'https://mastodon.social/tags/Zürich.rss',
    'https://mastodon.social/tags/Z%C3%BCrich': 'https://mastodon.social/tags/Z%C3%BCrich.rss',
    'https://mastodon.social/@ada': 'https://mastodon.social/@ada.rss',
    'https://mastodon.social/@ada@social.example':
      'https://social.example/.well-known/webfinger?resource=acct:ada@social.example',
  },
  telegram: {
    'https://telegram.dog/durov': 'https://t.me/s/durov#follow-page',
    'https://durov.t.me': 'https://t.me/s/durov#follow-page',
    'https://t.me/+abcdef': undefined,
  },
  bluesky: {
    '\u202aada.bsky.social\u202c': 'https://bsky.app/profile/ada.bsky.social/rss',
    'https://bsky.app/profile/ada.example/post/3k': 'https://bsky.app/profile/ada.example/rss',
    'https://bsky.app/profile/ada.example/feed/hot': undefined,
  },
  lemmy: {
    'https://lemmy.world/c/linux@lemmy.ml?sort=Active':
      'https://lemmy.ml/feeds/c/linux.xml?sort=New',
  },
  'hacker-news': {
    'https://news.ycombinator.com/submitted?id=pg': 'https://hnrss.org/submitted?id=pg',
    'news.ycombinator.com/ask': 'https://hnrss.org/ask',
    'news.ycombinator.com': 'https://hnrss.org/frontpage',
    'https://hnrss.org/newest?q=rust': undefined,
  },
  'google-trends': {
    uk: 'https://trends.google.com/trending/rss?geo=GB',
    'https://trends.google.com/trending?geo=US-NY&hl=en':
      'https://trends.google.com/trending/rss?geo=US-NY',
  },
  github: {
    'https://github.com/tauri-apps/tauri/issues?q=1':
      'https://github.com/tauri-apps/tauri/releases.atom',
    'https://github.com/a/b/commits/main': 'https://github.com/a/b/commits/main.atom',
    torvalds: 'https://github.com/torvalds.atom',
  },
  gitlab: {
    'https://git.example/team/app/-/tags':
      'https://git.example/team/app/-/tags?format=atom&sort=updated_desc',
  },
  rubygems: {
    'gem install rails': 'https://rubygems.org/gems/rails/versions.atom',
    'https://rubygems.org/profiles/ada': undefined,
  },
  nuget: {
    'https://www.nuget.org/packages/Dapper/2.1.0': 'https://www.nuget.org/packages/Dapper/atom.xml',
    'Entity Framework': undefined,
  },
  'status-page': {
    GitHub: 'https://www.githubstatus.com/history.atom',
    Jira: 'https://jira-software.status.atlassian.com/history.atom',
    'https://status.example.com/': 'https://status.example.com/history.atom',
  },
  'stack-overflow': {
    'c#': 'https://stackoverflow.com/feeds/tag?tagnames=c%23&sort=newest',
    'https://unix.stackexchange.com/questions/tagged/bash':
      'https://unix.stackexchange.com/feeds/tag?tagnames=bash&sort=newest',
    'https://stackoverflow.com/tags/rust/info':
      'https://stackoverflow.com/feeds/tag?tagnames=rust&sort=newest',
    'https://stackoverflow.com/questions/11227809/why':
      'https://stackoverflow.com/feeds/question/11227809',
    'https://stackoverflow.com/users/22656/jon': 'https://stackoverflow.com/feeds/user/22656',
  },
  'dev-to': {
    'https://dev.to/feed/tag/rust': 'https://dev.to/feed/tag/rust',
    'https://dev.to/ada/a-post-1a2b': 'https://dev.to/feed/ada',
    'night trains': undefined,
  },
  cve: { medium: undefined, 'https://example.com': undefined },
  'mailing-lists': {
    'Full Disclosure': 'https://seclists.org/rss/fulldisclosure.rss',
    'Daily Dave': 'https://seclists.org/rss/dailydave.rss',
    NANOG: 'https://seclists.org/rss/nanog.rss',
  },
  arxiv: {
    'cs.CL': 'https://rss.arxiv.org/rss/cs.CL',
    'cs.CL+math': 'https://rss.arxiv.org/rss/cs.CL+math',
    'https://arxiv.org/list/cs.CL/recent': 'https://rss.arxiv.org/rss/cs.CL',
    'https://arxiv.org/abs/2005.14165': undefined,
    transformers:
      'https://export.arxiv.org/api/query?search_query=all:%22transformers%22&sortBy=submittedDate&sortOrder=descending&max_results=40',
    'https://arxiv.org/search/?query=night+trains&searchtype=all':
      'https://export.arxiv.org/api/query?search_query=all:%22night%20trains%22&sortBy=submittedDate&sortOrder=descending&max_results=40',
  },
  biorxiv: {
    'Plant Biology': 'https://connect.biorxiv.org/biorxiv_xml.php?subject=plant_biology',
    'med: HIV/AIDS': 'https://connect.medrxiv.org/medrxiv_xml.php?subject=hiv_aids',
    'https://www.medrxiv.org/collection/infectious-diseases':
      'https://connect.medrxiv.org/medrxiv_xml.php?subject=infectious_diseases',
  },
  letterboxd: {
    'https://letterboxd.com/davidehrlich/films/': 'https://letterboxd.com/davidehrlich/rss/',
    'David Ehrlich': undefined,
  },
  flickr: {
    Zürich: 'https://www.flickr.com/services/feeds/photos_public.gne?format=atom&tags=Z%C3%BCrich',
  },
  shares: {
    'aapl, sap.de, brk.b':
      'https://feeds.finance.yahoo.com/rss/2.0/headline?s=AAPL%2CSAP.DE%2CBRK-B&region=US&lang=en-US',
    'https://finance.yahoo.com/quote/BRK-B/news':
      'https://feeds.finance.yahoo.com/rss/2.0/headline?s=BRK-B&region=US&lang=en-US',
  },
}

test('knows the address of a feed from a name or a link', () => {
  const found = Object.entries(cases).map(([id, texts]) => [
    id,
    Object.fromEntries(
      Object.keys(texts).map((text) => [text, addressAt(sourceOf(id), text, 'de')]),
    ),
  ])
  expect(Object.fromEntries(found)).toEqual(cases)
  for (const source of sources)
    if (source.rules && !source.search)
      expect(addressAt(source, source.example), source.id).toMatch(/^https:/)
})

test('looks for an article of Wikipedia before it follows one', async () => {
  const { http } = web({
    'https://de.wikipedia.org/w/api.php?action=opensearch&format=json&redirects=resolve&limit=8&search=AC%2FDC':
      JSON.stringify(['AC/DC', ['AC/DC'], [''], ['']]),
  })
  const [first] = await findAt(sourceOf('wikipedia'), 'AC/DC', http, 'de')
  expect(first).toMatchObject({
    title: 'AC/DC',
    url: 'https://de.wikipedia.org/w/index.php?title=AC%2FDC&action=history&feed=atom&limit=50',
  })
})

test('asks the domain of a Mastodon handle where the person lives', async () => {
  const { http } = web({
    'https://example.com/.well-known/webfinger?resource=acct:ada@example.com': JSON.stringify({
      subject: 'acct:ada@example.com',
      aliases: ['https://social.example.com/@ada', 'https://social.example.com/users/ada'],
    }),
    'https://social.example.com/@ada.rss': rss('Ada'),
  })
  expect(await findAt(sourceOf('mastodon'), '@ada@example.com', http)).toMatchObject([
    { title: 'Ada', url: 'https://social.example.com/@ada.rss' },
  ])
})

test('offers the feed of a WordPress site for the link of a post, not its comments', async () => {
  const { http } = web({
    'https://a.example/post/feed/':
      '<rss version="2.0"><channel><title>Comments on: Post</title></channel></rss>',
    'https://a.example/post/': '<link rel="alternate" type="application/rss+xml" href="/feed/">',
    'https://a.example/feed/': rss('A site'),
  })
  const found = await discover('https://a.example/post/', http)
  expect(found).toMatchObject([{ title: 'A site' }])
})

test('does not offer the feed of a whole service for a link without a feed', async () => {
  const { http } = web({
    'https://github.com/features/actions': '<p>Nothing here</p>',
    'https://github.com/feed': rss('The GitHub Blog'),
    'https://dev.to/search?q=rust': '<p>Nothing here</p>',
    'https://dev.to/feed': rss('DEV Community'),
  })
  expect(await discover('https://dev.to/search?q=rust', http)).toEqual([])
})

test('says who refuses to answer, and why', async () => {
  const at = (id: string, text: string, status: number) => {
    const source = sourceOf(id)
    return findAt(source, text, web({ [addressAt(source, text) ?? '']: status }).http)
  }
  await expect(at('bluesky', 'ada.example', 403)).rejects.toThrow(
    'only to people who are signed in',
  )
  await expect(at('hacker-news', '200', 502)).rejects.toThrow('Hacker News has a problem right now')
  await expect(at('google-news', 'trains', 503)).rejects.toThrow('refuses this server (503)')
  await expect(at('wordpress', 'a.example', 403)).rejects.toThrow(
    'a.example does not let Flugpost in',
  )
})

test('reads the feeds that leave out what others have', () => {
  const trend = (
    title: string,
  ) => `<item><title>${title}</title><link>https://trends.google.com/trending/rss?geo=DE</link>
    <pubDate>Thu, 24 Dec 2026 10:00:00 -0800</pubDate><ht:picture>https://img.example/1.jpg</ht:picture>
    <ht:news_item><ht:news_item_title>News on ${title}</ht:news_item_title><ht:news_item_url>https://news.example/${title}</ht:news_item_url></ht:news_item></item>`
  const trends = parseFeed(
    rss(
      'Daily',
      trend('snow') + trend('trains'),
      ' xmlns:ht="https://trends.google.com/trending/rss"',
    ),
    'https://trends.google.com/trending/rss?geo=DE',
  )
  expect(trends.articles).toMatchObject([
    {
      title: 'snow',
      url: 'https://news.example/snow',
      imageUrl: 'https://img.example/1.jpg',
      text: 'News on snow',
    },
    { title: 'trains', url: 'https://news.example/trains' },
  ])

  const bing = (tid: string) =>
    parseFeed(
      rss(
        'Bing',
        `<item><title>One</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;tid=${tid}&amp;url=https%3a%2f%2fnews.example%2fone&amp;c=1</link></item>`,
      ),
      'https://www.bing.com/news/search?q=x&format=rss',
    ).articles[0]
  expect(bing('1')).toMatchObject({ url: 'https://news.example/one' })
  expect(bing('2')?.guid).toBe(bing('1')?.guid)

  const paper = (version: number) =>
    parseFeed(
      `<feed xmlns="http://www.w3.org/2005/Atom"><title>arXiv Query: search_query=all:"night trains"&amp;id_list=&amp;start=0&amp;max_results=40</title>
       <entry><id>http://arxiv.org/abs/2005.14124v${version}</id><title>One</title></entry></feed>`,
      'https://export.arxiv.org/api/query?search_query=all:%22night%20trains%22',
    )
  expect(paper(1).title).toBe('night trains · arXiv')
  expect(paper(3).articles[0]?.guid).toBe(paper(1).articles[0]?.guid)

  const { articles } = parseFeed(
    rss(
      'Blog',
      `<item><title>One</title><guid>1</guid><description>&lt;p&gt;Snow &lt;img src="https://s.w.org/images/core/emoji/16.0.1/72x72/2744.png" alt="❄" class="wp-smiley" style="height: 1em;" /&gt; today&lt;/p&gt;</description></item>`,
    ),
    'https://a.example/feed/',
  )
  expect(articles[0]).toMatchObject({ text: 'Snow ❄ today', imageUrl: undefined })
})
