import { expect, test } from 'vitest'
import { hasMark, isChallenge } from '../src/feed/challenge.ts'
import { rss, setup } from './setup.ts'

const titled = (title: string) => `<!doctype html><html><head><title>${title}</title></head></html>`
/** The start of what Anubis sends with status 200, in a language that nobody made a list for. */
const anubis = `<!doctype html><html lang="fi"><head><title>Varmistetaan, ettet ole botti!</title>
  <script id="anubis_version" type="application/json">"v1.22.0"</script></head></html>`

const answer = (text: string, status = 200, headers = {}) => ({
  ok: status < 300,
  status,
  text,
  headers: new Headers(headers),
})

const articles = ['The first article', 'The second article', 'The third article']
  .map((name, at) => `<h2><a href="/pages/${at}">${name}</a></h2>`)
  .join('')

test('knows the pages that keep robots out', () => {
  for (const [name, value] of [
    ['cf-mitigated', 'challenge'],
    ['SG-Captcha', 'challenge'],
    ['x-amzn-waf-action', 'challenge'],
    ['x-amzn-waf-action', 'captcha'],
  ] as const)
    expect(isChallenge(answer('', 202, { [name]: value })), name).toBe(true)
  for (const text of [
    anubis,
    '<html><head><script src="/_Incapsula_Resource?SWJIYLWA=1"></script><body></body></html>',
    '<html><iframe src="/_Incapsula_Resource?CWUDNSAI=1">Incapsula incident ID: 8</iframe></html>',
    titled('Just a moment...'),
    titled('One moment, please...'),
    // PyPI sends this one with status 200.
    '<!DOCTYPE html>\n<html lang="en"><title>Client Challenge</title>',
    titled('Verifying you are human'),
    titled('Are you a robot?'),
    '\n<HTML><TITLE lang="en">\n  Checking your browser before accessing alpha.example</TITLE>',
  ])
    expect(isChallenge(answer(text)), text).toBe(true)
})

test('does not take anything else for one of them', () => {
  for (const text of [
    '',
    '<html><title>',
    titled('Alpha, news for humans'),
    titled('Robots learn to sail'),
    titled('Harbors at night | Just a moment'),
    // The end of this feed is missing.
    '<?xml version="1.0"?><rss version="2.0"><channel><title>Just a moment</title><item><title>x',
    // A form often has such a question too, and Cloudflare and Imperva add their scripts to every page.
    `${titled('Alpha')}<form><div class="g-recaptcha"></div><button>I am not a robot</button></form>
      <script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script><script src="/_Incapsula_Resource?SWJ=1"></script>`,
  ])
    expect(isChallenge(answer(text)), text).toBe(false)
  // These are made to take long.
  const begin = performance.now()
  expect(isChallenge(answer(`<html>${'<title'.repeat(1_000_000)}`))).toBe(false)
  expect(isChallenge(answer(`<!--${'x'.repeat(10_000_000)}--><html>`))).toBe(false)
  expect(isChallenge(answer(`<html><title>${'you are '.repeat(1_000_000)}`))).toBe(false)
  expect(performance.now() - begin).toBeLessThan(2000)
})

test('is only sure where more than the title says so', () => {
  expect(hasMark(answer(anubis))).toBe(true)
  expect(hasMark(answer(titled('Just a moment...')))).toBe(false)
  const about = `${titled('How Anubis works')}<pre>&lt;script id="anubis_version"></pre>`
  expect(hasMark(answer(about))).toBe(false)
  // With an error, this page of Imperva says that the website behind it is down.
  const imperva = '<html><iframe src="/_Incapsula_Resource?edet=8"></iframe></html>'
  expect([200, 503].map((status) => hasMark(answer(imperva, status)))).toEqual([true, false])
})

test('says why a feed does not load when its website keeps robots out', async () => {
  const [alpha, beta] = ['https://alpha.example/feed', 'https://beta.example/feed']
  const news = 'https://list.example/news'
  const list = `${titled('List')}${articles}`
  const pages = {
    [alpha]: rss('Alpha', [{ title: 'Just a moment' }]),
    [beta]: rss('Beta', [{ title: 'Two' }]),
    [news]: list,
    [`${news}#follow-page`]: list,
  }
  let instead: string | undefined
  const { client, engine, pass } = await setup(pages, {}, (url) =>
    instead === undefined || url === beta
      ? undefined
      : Promise.resolve({ url, ...answer(instead) }),
  )
  for (const url of [alpha, beta, news]) await client.call('feeds.add', { url })
  const errors = async () => {
    pass(24 * 60)
    await engine.tick()
    const { feeds } = await client.call('feeds.list', {})
    return Object.fromEntries(feeds.map(({ title, error }) => [title, error]))
  }
  expect(await errors()).toEqual({ Alpha: null, Beta: null, List: null })

  const kept = 'The website checks that visitors are human and does not let Flugpost in.'
  for (instead of [anubis, titled('Just a moment...')])
    expect(await errors()).toEqual({ Alpha: kept, Beta: null, List: kept })
  // The website lets everybody in, but the feed is gone.
  instead = titled('Alpha has a new home')
  expect(await errors()).toEqual({
    Alpha: 'There is no feed at this address any more.',
    Beta: null,
    List: 'This page has no list of articles.',
  })
  instead = undefined
  expect(await errors()).toEqual({ Alpha: null, Beta: null, List: null })
})

/** A web of these pages. All others are missing, or a check for robots. */
const webOf = (pages: Record<string, string>, check?: string) => (url: string) => {
  const text = pages[url] ?? check
  return Promise.resolve({ url, ...answer(text ?? '', text === undefined ? 404 : 200) })
}
const linked = (href: string, more = '') =>
  `${titled('Alpha')}<link rel="alternate" type="application/rss+xml" href="${href}">${more}`
const home = 'https://alpha.example/'
const alphaNews = rss('Alpha', [{ title: 'One' }])

test('says so when someone adds a website that keeps robots out', async () => {
  let web = webOf({}, anubis)
  const { client } = await setup({}, {}, (url) => web(url))
  const find = () => client.call('feeds.find', { url: 'alpha.example' })
  const findAt = (source: string, text: string) => client.call('discover.find', { source, text })
  const kept = 'alpha.example checks that visitors are human and does not let Flugpost in.'
  await expect(find()).rejects.toThrow(kept)
  await expect(client.call('feeds.add', { url: 'alpha.example' })).rejects.toThrow(kept)
  await expect(findAt('wordpress', 'alpha.example')).rejects.toThrow(kept)
  const service = 'https://pypi.org/search/?q=mail'
  await expect(client.call('feeds.find', { url: service })).rejects.toThrow('pypi.org checks that')
  // Only its feed is behind such a page.
  web = webOf({ [home]: linked('/rss'), 'https://alpha.example/rss': anubis })
  await expect(find()).rejects.toThrow(kept)
  // Then the list of articles on its page is still better than nothing.
  web = webOf({ [home]: linked('/rss', articles), 'https://alpha.example/rss': anubis })
  expect((await find()).feeds).toMatchObject([{ url: `${home}#follow-page`, isPage: true }])
  web = webOf({ [home]: titled('Alpha') })
  await expect(find()).rejects.toThrow('No articles were found at alpha.example.')
  await expect(findAt('wordpress', 'alpha.example')).rejects.toThrow('Nothing was found there.')
})

test('finds a feed also where a website keeps robots out of everything else', async () => {
  let web = webOf({ 'https://alpha.example/rss.xml': alphaNews }, anubis)
  const { client } = await setup({}, {}, (url) => web(url))
  const find = async (text: string) =>
    (await client.call('discover.find', { source: 'wordpress', text })).feeds.map(({ url }) => url)
  expect(await find('alpha.example')).toEqual(['https://alpha.example/rss.xml'])
  // WordPress has the comments of an article where its feed would be, and this one has a title like such a page.
  web = webOf({
    'https://alpha.example/one': linked('/feed/'),
    'https://alpha.example/one/feed/': rss('Comments on: Just a moment', []),
    'https://alpha.example/feed/': alphaNews,
  })
  expect(await find('https://alpha.example/one')).toEqual(['https://alpha.example/feed/'])
})

test('a network that asks whether someone is human still wants them to sign in', async () => {
  const beta = 'https://beta.example/feed'
  let isHotel = false
  const { client } = await setup({ [beta]: rss('Beta', [{ title: 'Two' }]) }, {}, (url) =>
    isHotel
      ? Promise.resolve({
          url,
          ...answer(titled('Human verification'), 200, { 'content-type': 'text/html' }),
        })
      : undefined,
  )
  await client.call('feeds.add', { url: beta })
  isHotel = true
  const url = 'alpha.example'
  await expect(client.call('feeds.add', { url })).rejects.toThrow('sign in first')
  await expect(client.call('discover.find', { source: 'wordpress', text: url })).rejects.toThrow(
    'sign in first',
  )
})

test('takes no check for robots for a whole article', async () => {
  const story = '<p>It begins here, and goes on for many more words than the feed had.</p>'.repeat(
    9,
  )
  const why = '<p>You see this because the owner of this website keeps out what reads it all.</p>'
  const page = (title: string, body: string) =>
    `<!doctype html><html><head><title>${title}</title></head><body><article>${body}</article></body></html>`
  const titles = ['One', 'Browser', 'Just a moment', 'Are you human? A große Frage (2019)']
  const items = titles.map((title) => ({ title, text: '<p>It begins.</p>' }))
  const pages: Record<string, string> = { 'https://alpha.example/feed': rss('Alpha', items) }
  let [text, headers] = ['', {}]
  const { client } = await setup(pages, {}, (url) =>
    url in pages ? undefined : Promise.resolve({ url, ...answer(text, 200, headers) }),
  )
  await client.call('feeds.add', { url: 'https://alpha.example/feed' })
  const { articles } = await client.call('articles.list', {})
  const load = (title: string) =>
    client.call('articles.loadFull', {
      id: articles.find((article) => article.title === title)?.id ?? '',
    })
  const refused = 'site.example shows this article only in a browser.'
  for (text of [
    // Long enough for an article, and Anubis can add the title of the real one.
    anubis.replace('</head>', `<meta property="og:title" content="One"></head>${why.repeat(9)}`),
    page('Client Challenge', why.repeat(9)),
    page('Just a moment...', ''),
  ])
    await expect(load('One'), text).rejects.toThrow(refused)
  // A short title can also be a word of the check.
  text = page('Client Challenge', '<p>Try another browser.</p>')
  await expect(load('Browser')).rejects.toThrow(refused)
  headers = { 'sg-captcha': 'challenge' }
  text = ''
  await expect(load('One')).rejects.toThrow(refused)
  headers = {}

  // Nothing of it was kept, so the article can still come.
  const [one] = articles.filter(({ title }) => title === 'One')
  expect(await client.call('articles.get', { id: one?.id ?? '' })).toMatchObject({
    full: false,
    more: 'likely',
  })
  // Such a name of an article or a website does not matter.
  text = page('Just a moment | One', story)
  expect((await load('One')).full).toBe(true)
  text = page('Just a moment', story)
  expect((await load('Just a moment')).full).toBe(true)
  text = page('Are you human? A gro&szlig;e Frage', story)
  expect((await load('Are you human? A große Frage (2019)')).full).toBe(true)
})
