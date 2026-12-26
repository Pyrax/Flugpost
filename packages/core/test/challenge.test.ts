import { expect, test } from 'vitest'
import { isChallenge } from '../src/feed/challenge.ts'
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
  expect(isChallenge(answer(`<html><title>${'you are '.repeat(1_000_000)}`))).toBe(false)
  expect(performance.now() - begin).toBeLessThan(2000)
})

test('says why a feed does not load when its website keeps robots out', async () => {
  const [alpha, beta] = ['https://alpha.example/feed', 'https://beta.example/feed']
  const news = 'https://list.example/news'
  const links = ['The first article', 'The second article', 'The third article']
  const list = `${titled('List')}${links.map((name, at) => `<h2><a href="/pages/${at}">${name}</a></h2>`).join('')}`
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
