import { expect, test, vi } from 'vitest'
import { discover, findAt } from '../src/feed/discover.ts'
import { parseFeed } from '../src/feed/parse.ts'
import { addressAt, sources } from '../src/feed/sources.ts'
import { type Http, type HttpOptions, httpOver } from '../src/http.ts'
import { setup } from './setup.ts'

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
    'https://youtu.be/dQw4w9WgXcQ?si=1': 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ': 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/@liveoverflow/videos': 'https://www.youtube.com/@liveoverflow',
    '@watchmojo': 'https://www.youtube.com/@watchmojo',
    liveoverflow: 'https://www.youtube.com/@liveoverflow',
    '@日本語': 'https://www.youtube.com/@日本語',
    'https://www.youtube.com/clip/Ugkx1': undefined,
    'https://www.youtube.com/': undefined,
  },
  rsshub: {
    '/google/news/Top stories/hl=en-US': 'https://rsshub.app/google/news/Top%20stories/hl=en-US',
    'https://rss.example/a/b c?key=1': 'https://rss.example/a/b%20c?key=1',
  },
  vimeo: {
    'https://vimeo.com/nkistudio/videos': 'https://vimeo.com/nkistudio/videos/rss',
    'https://vimeo.com/channels/staffpicks': 'https://vimeo.com/channels/staffpicks/videos/rss',
    '@nkistudio': 'https://vimeo.com/nkistudio/videos/rss',
    'Staff Picks': undefined,
    'https://vimeo.com/': undefined,
  },
  soundcloud: {
    'https://m.soundcloud.com/nasa/tracks': 'https://soundcloud.com/nasa',
    'Soundcloud.com/nasa': 'https://soundcloud.com/nasa',
    'Soft Cell': undefined,
    Björk: undefined,
    'https://on.soundcloud.com/AbC123xyz': undefined,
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
    'three.js': 'https://github.com/three.js.atom',
    'https://github.com/torvalds?tab=repositories': 'https://github.com/torvalds.atom',
    'git@github.com:tauri-apps/tauri.git': 'https://github.com/tauri-apps/tauri/releases.atom',
    'https://github.com/neovim/neovim/discussions.atom':
      'https://github.com/neovim/neovim/discussions.atom',
    'https://github.com/': undefined,
  },
  gitlab: {
    'gitlab.com/gitlab-org/gitlab-runner':
      'https://gitlab.com/gitlab-org/gitlab-runner/-/tags?format=atom&sort=updated_desc',
    'http://192.168.1.10:8080/team/app.git':
      'http://192.168.1.10:8080/team/app/-/tags?format=atom&sort=updated_desc',
    'https://gitlab.gnome.org/GNOME/gimp?ref_type=heads#readme':
      'https://gitlab.gnome.org/GNOME/gimp/-/tags?format=atom&sort=updated_desc',
    'group/part/project/':
      'https://gitlab.com/group/part/project/-/tags?format=atom&sort=updated_desc',
    'https://git.example/team/app/-/tags':
      'https://git.example/team/app/-/tags?format=atom&sort=updated_desc',
  },
  codeberg: {
    'ziglang/zig': 'https://codeberg.org/ziglang/zig/tags.rss',
    'codeberg.org/ziglang/zig': 'https://codeberg.org/ziglang/zig/tags.rss',
    'https://code.example/ada/app.git': 'https://code.example/ada/app/tags.rss',
    '192.168.1.10:3000/me/app/releases': 'http://192.168.1.10:3000/me/app/tags.rss',
  },
  discourse: {
    'https://meta.discourse.org/tag/rss/76': 'https://meta.discourse.org/tag/rss/76.rss',
    'https://meta.discourse.org/c/dev/7/l/latest?order=created':
      'https://meta.discourse.org/c/dev/7.rss',
    'Https://forum.example.org?tl=de': 'https://forum.example.org/latest.rss',
    'Home Assistant': undefined,
  },
  pypi: {
    'pip install -U "requests>=2"': 'https://pypi.org/rss/project/requests/releases.xml',
    'requests 2.32.3': 'https://pypi.org/rss/project/requests/releases.xml',
    'https://pypi.python.org/pypi/zope.interface/5.0':
      'https://pypi.org/rss/project/zope.interface/releases.xml',
    'scikit learn': undefined,
  },
  crates: {
    'cargo add serde': 'https://static.crates.io/rss/crates/serde.xml',
    'serde_json = "1.0"': 'https://static.crates.io/rss/crates/serde_json.xml',
    'https://crates.io/crates/serde/1.0.228': 'https://static.crates.io/rss/crates/serde.xml',
    'https://crates.io/keywords/async': undefined,
    'async std': undefined,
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

test('takes a name with a server for a person on Mastodon, and says what to do with an email address', async () => {
  const { client } = await setup({
    'https://social.example/.well-known/webfinger?resource=acct:ada@social.example':
      '{"aliases":["https://social.example/@ada"]}',
    'https://social.example/@ada.rss': rss('Ada'),
    'https://ada@blog.example/': '<link rel="alternate" type="application/rss+xml" href="/feed">',
    'https://ada@blog.example/feed': rss('The blog of this domain'),
  })
  const find = (url: string) => client.call('feeds.find', { url })
  expect((await find('ada@social.example')).feeds).toMatchObject([{ title: 'Ada' }])
  await expect(find('ada@blog.example')).rejects.toThrow('This looks like an email address')
  await expect(find('git@code.example:ada/reader.git')).rejects.not.toThrow('email')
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

test('finds an old website that only knows http, unless someone asks for https', async () => {
  const { http } = web({ 'http://a.example/': rss('Old') })
  const only: typeof http = async (url, options) => {
    if (url.startsWith('https:')) throw new TypeError('fetch failed')
    return http(url, options)
  }
  expect(await discover('a.example', only)).toMatchObject([{ url: 'http://a.example/' }])
  await expect(discover('https://a.example', only)).rejects.toThrow('fetch failed')
})

test('does not offer the feed of a whole service for a link without a feed', async () => {
  const { http } = web({
    'https://github.com/features/actions': '<p>Nothing here</p>',
    'https://github.com/feed': rss('The GitHub Blog'),
    'https://dev.to/search?q=rust': '<p>Nothing here</p>',
    'https://dev.to/feed': rss('DEV Community'),
    'https://github.blog/feed/': rss('The GitHub Blog'),
  })
  expect(await discover('https://dev.to/search?q=rust', http)).toEqual([])
  expect(await discover('https://github.com/ada/private', http)).toEqual([])
})

test('asks for the type of a feed only where it is needed', async () => {
  // Forgejo and Gitea answer every address of a project with its commits when someone asks for RSS by its type.
  const { http } = web({
    'https://codeberg.org/ada/app': '<p>The project</p>',
    'https://codeberg.org/ada/app/tags.rss': rss('Tags'),
    'https://openrss.org/a.example': rss('A'),
  })
  const seen: Record<string, string | undefined> = {}
  const watched: Http = (url, options) => {
    seen[url] = options?.headers?.Accept
    return http(url, options)
  }
  await discover('https://codeberg.org/ada/app', watched)
  await discover('https://openrss.org/a.example', watched)
  expect(seen).toEqual({
    'https://codeberg.org/ada/app': undefined,
    'https://codeberg.org/ada/app/tags.rss': undefined,
    'https://openrss.org/a.example': expect.stringContaining('application/rss+xml'),
  })
})

test('takes the front page of a service for the whole service', async () => {
  const top = 'https://news.google.com/rss?hl=de&gl=DE&ceid=DE:de'
  const { http } = web({
    [top]: rss('Top stories'),
    'https://en.wikipedia.org/wiki/Main_Page':
      '<link rel="alternate" type="application/atom+xml" href="https://en.wikipedia.org/featured">',
    'https://en.wikipedia.org/featured': rss('Featured articles'),
  })
  const led: Http = async (url, options) => {
    const isFront = url === 'https://en.wikipedia.org' || url === 'https://en.wikipedia.org/'
    return http(isFront ? 'https://en.wikipedia.org/wiki/Main_Page' : url, options)
  }
  expect(await discover('en.wikipedia.org', led)).toMatchObject([{ title: 'Featured articles' }])
  expect(await discover('https://news.google.com/home?hl=de&gl=DE&ceid=DE:de', http)).toMatchObject(
    [{ title: 'Top stories', url: top }],
  )
})

test('knows a paper again that was stored with the number of its revision', async () => {
  const url = 'https://export.arxiv.org/api/query?search_query=all:%22trains%22'
  const paper = `<feed xmlns="http://www.w3.org/2005/Atom"><title>arXiv Query</title><entry>
    <id>http://arxiv.org/abs/2612.10002v3</id><title>One</title><published>2026-12-23T10:00:00Z</published></entry></feed>`
  const { client, engine, pass } = await setup({ [url]: paper })
  await client.call('feeds.add', { url })
  const { db } = engine.system
  await db.run("UPDATE articles SET id = 'old', guid = 'http://arxiv.org/abs/2612.10002v2'", [])
  pass(24 * 60)
  await engine.tick()
  const { articles } = await client.call('articles.list', { view: 'all' })
  expect(articles.map(({ id }) => id)).toEqual(['old'])
})

test('tells people and organizations at GitHub apart', async () => {
  const feed = (entry = '') =>
    `<feed xmlns="http://www.w3.org/2005/Atom"><title>GitHub Public Timeline Feed</title>${entry}</feed>`
  const { http } = web({
    'https://github.com/ada.atom': feed(
      '<entry><id>1</id><title>ada starred a project</title></entry>',
    ),
    'https://github.com/tauri-apps.atom': feed(),
    'https://api.github.com/users/tauri-apps': '{"login": "tauri-apps", "type": "Organization"}',
    'https://github.com/quiet.atom': feed(),
    'https://api.github.com/users/quiet': '{"login": "quiet", "type": "User"}',
    'https://github.com/unknown.atom': feed(),
    'https://github.com/tauri-apps/new/releases.atom': feed(),
  })
  const at = (text: string) => findAt(sourceOf('github'), text, http)
  expect(await at('ada')).toMatchObject([{ title: 'ada on GitHub', articles: 1 }])
  await expect(at('tauri-apps')).rejects.toThrow('enter one of its projects')
  for (const text of ['quiet', 'unknown', 'tauri-apps/new'])
    expect(await at(text), text).toMatchObject([{ articles: 0 }])
})

test('looks up the one package that a link to npm names', async () => {
  const latest = (repository: unknown) => JSON.stringify({ repository })
  const { http, asked } = web({
    'https://registry.npmjs.org/@babel%2Fcore/latest': latest({
      url: 'https://github.com/babel/babel.git',
    }),
    'https://registry.npmjs.org/n/latest': latest('github:tj/n'),
    'https://registry.npmjs.org/@gitlab%2Fui/latest': latest({
      url: 'git+https://gitlab.com/gitlab-org/gitlab-ui.git',
    }),
    'https://registry.npmjs.org/q/latest': 503,
  })
  const at = (text: string) => findAt(sourceOf('npm'), text, http)
  for (const name of ['%40babel%2Fcore', '%40babel/core', '@babel/core/v/7.0.0'])
    expect(await at(`https://www.npmjs.com/package/${name}`), name).toMatchObject([
      { title: '@babel/core', url: 'https://github.com/babel/babel/releases.atom' },
    ])
  expect(await at('n')).toMatchObject([{ url: 'https://github.com/tj/n/releases.atom' }])
  await expect(at('https://www.npmjs.com/package/@gitlab/ui')).rejects.toThrow(
    'names no project on GitHub',
  )
  await expect(at('q')).rejects.toThrow('npm did not answer')
  expect(await at('https://www.npmjs.com/~ada')).toEqual([])
  expect(asked).toHaveLength(6)
})

test('says who refuses to answer, and why', async () => {
  for (const status of [403, 404])
    await expect(
      discover(
        'https://www.reddit.com/r/linux/',
        web({ 'https://www.reddit.com/r/linux/': status }).http,
      ),
    ).rejects.toThrow('Reddit switched off all its feeds')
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

test('finds the author, the number and the picture in every kind of feed', () => {
  const json = {
    version: 'https://jsonfeed.org/version/1.1',
    title: 'Blog',
    items: [{ id: 7, url: '/one', content_text: 'Snow & ice', author: { name: 'Ada' } }],
  }
  expect(parseFeed(JSON.stringify(json), 'https://a.example/feed.json').articles).toMatchObject([
    { guid: '7', url: 'https://a.example/one', author: 'Ada', text: 'Snow & ice' },
  ])
  const video = parseFeed(
    `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><title>Ada</title>
     <entry><id>yt:1</id><title>One</title><author><name>Ada</name></author><media:group>
     <media:thumbnail url="https://i.example/1.jpg" width="480"/><media:description>On snow</media:description></media:group></entry></feed>`,
    'https://www.youtube.com/feeds/videos.xml?channel_id=1',
  )
  expect(video.articles).toMatchObject([
    { author: 'Ada', imageUrl: 'https://i.example/1.jpg', text: 'On snow' },
  ])
  const note = {
    ...json,
    items: [{ id: 1, content_text: 'Shop:\nhttps://a.example/x?a=1&b=2。\n\nBye' }],
  }
  expect(parseFeed(JSON.stringify(note), 'https://a.example/feed.json').articles[0]?.content).toBe(
    'Shop:<br><a href="https://a.example/x?a=1&amp;b=2">https://a.example/x?a=1&amp;b=2</a>。<p>Bye',
  )
  const { articles } = parseFeed(
    `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><title>Ada</title>
     <entry><id>1</id><title>One</title><summary>A long\nline</summary><media:content url="https://i.example/2.jpg" medium="image"/>
     <link rel="enclosure" href="https://i.example/2.mp3" type="audio/mpeg"/></entry>
     <entry><id>2</id><title>Two</title><link rel="enclosure" href="https://i.example/3.jpg" type="image/jpeg"/></entry></feed>`,
    'https://a.example/atom.xml',
  )
  expect(articles).toMatchObject([
    {
      imageUrl: 'https://i.example/2.jpg',
      content: '<audio src="https://i.example/2.mp3"></audio>A long\nline',
    },
    { imageUrl: 'https://i.example/3.jpg' },
  ])
  const episode = (name: string) =>
    `<item><title>${name}</title><itunes:summary>About ${name}</itunes:summary><itunes:image href="/${name}.jpg"/></item>`
  const podcast = rss(
    'Podcast',
    `<itunes:image href="/cover.jpg"/>${episode('one')}${episode('cover')}`,
    ' xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"',
  )
  expect(parseFeed(podcast, 'https://p.example/feed').articles).toMatchObject([
    { text: 'About one', imageUrl: 'https://p.example/one.jpg' },
    // That of the whole podcast says nothing about an episode.
    { text: 'About cover', imageUrl: undefined },
  ])
  const timed = parseFeed(rss('Blog', undefined, '').replace('<item>', '<ttl>90</ttl><item>'), '')
  expect(timed.ttl).toBe(90)
})

test('keeps a tag that a title is about, and drops those that format it', () => {
  const titleOf = (title: string) =>
    parseFeed(
      rss('Blog', `<item><title>${title}</title><description>A text.</description></item>`),
      'https://a.example/feed',
    ).articles[0]?.title
  expect(titleOf('Use &lt;button&gt;, not &lt;/div&gt;')).toBe('Use <button>, not </div>')
  expect(titleOf('What &lt;a&gt; is for')).toBe('What <a> is for')
  expect(titleOf('&lt;b class="x"&gt;Bold&lt;/b&gt; &amp;amp; 1 &lt; 2')).toBe('Bold & 1 < 2')
  expect(titleOf('&lt;h2&gt;Role of &lt;scp&gt;DNA&lt;/scp&gt;&lt;/h2&gt;')).toBe('Role of DNA')
  // One of signs that nobody sees would be an empty row in the lists.
  expect(titleOf('&#8203;&#8206;')).toBe('A text.')
})

test('reads dates with the zones that feeds name, and takes an impossible one for none', () => {
  const dateOf = (date: string) =>
    parseFeed(
      rss('Blog', `<item><title>One</title><pubDate>${date}</pubDate></item>`),
      'https://a.example/feed',
      Date.UTC(2026, 11, 24),
    ).articles[0]?.publishedAt
  expect(dateOf('Wed, 23 Dec 2026 10:00:00 CET')).toBe(Date.UTC(2026, 11, 23, 9))
  expect(dateOf('Wed, 23 Dec 2026 10:00:00 EST')).toBe(Date.UTC(2026, 11, 23, 15))
  expect(dateOf('0001-01-01T00:00:00Z')).toBeUndefined()
})

test('knows an article without an id again, whatever its link counts', () => {
  const guidOf = (query: string) =>
    parseFeed(
      `<rss version="2.0"><channel><title>Blog</title><item><title>One</title><link>https://a.example/1${query}</link></item></channel></rss>`,
      'https://a.example/feed',
    ).articles[0]?.guid
  expect(guidOf('?utm_source=a&amp;utm_medium=b&amp;page=2&amp;utm_campaign=c')).toBe(
    'https://a.example/1?page=2',
  )
  expect(guidOf('?utm_source=a&amp;utm_medium=b&amp;fbclid=c')).toBe('https://a.example/1')
})

test('takes an id for what it is, and tells articles apart that share one', () => {
  const items = ['One', 'Two'].map(
    (title) => `<item><title>${title}</title><link>/${title}</link><guid>/</guid></item>`,
  )
  const { articles } = parseFeed(
    rss('Club', `${items.join('')}<item><title>Three</title><guid>4711</guid></item>`),
    'https://a.example/feed',
  )
  expect(articles.map(({ title, url }) => [title, url])).toEqual([
    ['One', 'https://a.example/One'],
    ['Two', 'https://a.example/Two'],
    ['Three', undefined],
  ])
})

test('reads feeds in old encodings, whatever they call them', async () => {
  const bytes = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?>Züge', 'latin1')
  const read = async (type: string, body: BodyInit = bytes) =>
    (
      await httpOver(async () => new Response(body, { headers: { 'Content-Type': type } }))(
        'https://a.example/',
      )
    ).text
  expect(await read('text/xml')).toContain('Züge')
  expect(await read('text/xml; charset="Latin1"')).toContain('Züge')
  expect(await read('text/xml; charset=windows-1251')).toContain('Zьge')
  expect(await read('text/xml', '<?xml version="1.0" encoding="utf-16"?>Züge')).toContain('Züge')
})

test('follows the channel itself and not one that it recommends', async () => {
  const [other, own] = ['a', 'b'].map((letter) => `UC${letter.repeat(22)}`)
  const channel = 'https://www.youtube.com/@ada'
  const feed = `https://www.youtube.com/feeds/videos.xml?channel_id=${own}`
  const pages: Record<string, string | number> = {
    [channel]: `{"channelId":"${other}"}\n{"externalId":"${own}"}`,
    [feed]: rss('Ada'),
  }
  const { http } = web(pages)
  const seen: HttpOptions[] = []
  const watched: Http = (url, options = {}) => {
    seen.push(options)
    return http(url, options)
  }
  expect(await findAt(sourceOf('youtube'), '@ada', watched)).toMatchObject([
    { url: feed, title: 'Ada' },
  ])
  expect(seen[0]?.headers).toMatchObject({
    Cookie: 'SOCS=CAI',
  })
  // The feeds of YouTube are gone for some hours a day.
  pages[feed] = 404
  await expect(findAt(sourceOf('youtube'), '@ada', http)).rejects.toThrow(
    'YouTube knows this name, but its feed does not answer right now',
  )
})

test('asks Open RSS for one feed after another', async () => {
  let open = 0
  const together: number[] = []
  const app = await setup({}, {}, async (url, options) => {
    const isFeed = options?.headers?.Accept?.includes('application/rss+xml')
    if (isFeed) together.push(++open)
    for (let step = 0; step < 5; step++) await Promise.resolve()
    if (isFeed) open -= 1
    return { ok: true, status: 200, url, text: rss(url), headers: new Headers() }
  })
  const { client, engine, pass } = app
  for (const page of ['a', 'b', 'c'])
    await client.call('feeds.add', { url: `https://openrss.org/${page}.example/news` })
  together.length = 0
  pass(24 * 60)
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  try {
    const visits = engine.tick()
    await vi.advanceTimersByTimeAsync(10_000)
    await visits
  } finally {
    vi.useRealTimers()
  }
  expect(together).toEqual([1, 1, 1])
})
