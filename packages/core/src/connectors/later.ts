import { type Context, UserError } from '../context.ts'
import { asHtml } from './formats.ts'
import { isSame } from './repeats.ts'
import { answerOf, at, basic, bearer, formOf, parsed, request } from './request.ts'
import { cut, withNote } from './texts.ts'
import { inGroup, key, type OutgoingItem, type Request } from './types.ts'

const address = (placeholder: string) => ({ id: 'url', label: 'Address', placeholder })

/** Cuts to what fits into an address, where a letter of Russian takes six characters and one of Japanese nine. */
const fitting = (text: string, most: number) => {
  let kept = ''
  let size = 9 // The sign for what is missing.
  for (const char of text) {
    size += encodeURIComponent(char).length
    if (size > most) return kept && `${kept.trimEnd()}…`
    kept += char
  }
  return kept
}

/** A comma starts the next tag there, and the names of rules have some. */
const inOneWord = (tag: string) => tag.replace(/[\s,]+/g, '-')

interface Saved {
  id: string | number
  url: string
  description?: string
}

/** Whether the note of an item is there or has room. The person may have saved the same page with another one, which stays. */
const takesNote = (item: OutgoingItem, note = '') =>
  !note || isSame(item, { title: item.title, text: `${item.url} ${note}` })

/** Changes an entry that was saved before, and tells whether it is still there. */
const changeEntry = async (context: Context, address: string, change: Request) =>
  (await request(context, address, { method: 'PATCH', expects: 404, ...change })).ok

/**
 * Services that keep articles for later. They get the address and load the article on their own. A later note changes the
 * entry that is there already, and what a person deleted there is saved anew.
 */
export const later = inGroup({ group: 'later', suggests: { bookmarks: true } }, [
  {
    id: 'readwise',
    name: 'Readwise Reader',
    help: 'Copy the access token from this page.',
    link: 'https://readwise.io/access_token',
    fields: [key],
    suggests: { bookmarks: true, summaries: true },
    takes: ['bookmarks', 'summaries', 'alerts'],
    updates: true,
    async send(context, { key }, item, log) {
      const headers = { Authorization: `Token ${key}` }
      const known = (await log.find(item.id))?.path
      const entry = `https://readwise.io/api/v3/update/${known}/`
      // Tags would replace the ones that the person gave it there.
      const change = { headers, json: { notes: item.note ?? '' } }
      if (known && (await changeEntry(context, entry, change))) return
      const { id } = await answerOf<{ id?: string }>(context, 'https://readwise.io/api/v3/save/', {
        headers,
        json: {
          // Every document needs an address. A summary has none of its own and brings its text along.
          url: item.url ?? `https://flugpost.invalid/${item.id}`,
          html: item.url ? undefined : asHtml(item.markdown),
          title: item.title,
          author: item.author ?? undefined,
          summary: item.text || undefined,
          image_url: item.image ?? undefined,
          published_date: item.publishedAt && new Date(item.publishedAt).toISOString(),
          tags: item.tags,
          notes: item.note,
          saved_using: 'Flugpost',
        },
      })
      if (id) await log.keep(item.id, id, '')
    },
  },
  {
    id: 'instapaper',
    name: 'Instapaper',
    help: 'Use the name and password of your account.',
    fields: [
      { id: 'user', label: 'Email or name' },
      { id: 'password', label: 'Password', secret: true, optional: true },
    ],
    async send(context, { user, password }, item) {
      const { status } = await request(context, 'https://www.instapaper.com/api/add', {
        headers: basic(user, password),
        form: { url: item.url ?? '', title: item.title, selection: cut(withNote(item), 1000) },
        expects: 403,
      })
      if (status === 403) throw new UserError('Instapaper did not accept the name or password.')
    },
  },
  {
    id: 'raindrop',
    name: 'Raindrop.io',
    help: 'Create an app on this page, open it and copy its test token.',
    link: 'https://app.raindrop.io/settings/integrations',
    fields: [{ ...key, label: 'Test token' }],
    updates: true,
    async send(context, { key }, item, log) {
      const headers = bearer(key)
      const address = 'https://api.raindrop.io/rest/v1/raindrop'
      const note = cut(item.note ?? '', 10_000)
      const known = (await log.find(item.id))?.path
      const change: Request = { method: 'PUT', headers, json: { note } }
      if (known && (await changeEntry(context, `${address}/${known}`, change))) return
      const { item: saved } = await answerOf<{ item?: { _id?: number } }>(context, address, {
        headers,
        json: {
          link: item.url,
          title: cut(item.title, 1000),
          excerpt: cut(item.text, 10_000),
          note,
          tags: item.tags,
          pleaseParse: {},
        },
      })
      if (saved?._id) await log.keep(item.id, String(saved._id), '')
    },
    async find(context, { key }, item) {
      const headers = bearer(key)
      const api = 'https://api.raindrop.io/rest/v1'
      const { ids = [] } = await answerOf<{ ids?: number[] }>(context, `${api}/import/url/exists`, {
        headers,
        json: { urls: [item.url] },
      })
      const newest = ids.sort((a, b) => b - a)[0]
      if (!newest || !item.note) return newest
      const { item: saved } = await answerOf<{ item: { note?: string } }>(
        context,
        `${api}/raindrop/${newest}`,
        { headers },
      )
      return takesNote(item, saved.note) ? newest : undefined
    },
  },
  {
    id: 'pinboard',
    name: 'Pinboard',
    help: 'Copy the API token from this page. It looks like name:1234. Everyone can see your bookmarks and notes there, unless you made them private in the settings of Pinboard.',
    link: 'https://pinboard.in/settings/password',
    fields: [{ ...key, label: 'API token' }],
    // The same address replaces the old entry there.
    updates: true,
    async send(context, { key = '' }, item) {
      const fields = {
        auth_token: key,
        url: item.url ?? '',
        description: cut(item.title, 255),
        tags: item.tags.map(inOneWord).join(' '),
        format: 'json',
      }
      // Everything travels in the address, and Pinboard refuses one with more than about 4100 characters.
      const extended = fitting(withNote(item), 3900 - formOf(fields).length)
      const query = formOf({ ...fields, extended })
      const { result_code: result } = await answerOf<{ result_code?: string }>(
        context,
        `https://api.pinboard.in/v1/posts/add?${query}`,
      )
      // It can also answer with a success when nothing was saved.
      if (result !== 'done')
        throw new UserError(`Pinboard did not save this${result ? `: ${result}` : ''}.`)
    },
  },
  {
    id: 'karakeep',
    name: 'Karakeep',
    help: 'Create a key in Karakeep under Settings, API Keys.',
    fields: [address('https://keep.example.org'), key],
    updates: true,
    async send(context, { url = '', key }, item, log) {
      const headers = bearer(key)
      const bookmarks = at(url, '/api/v1/bookmarks')
      const known = (await log.find(item.id))?.path
      const change = { headers, json: { note: item.note ?? '' } }
      if (known && (await changeEntry(context, `${bookmarks}/${known}`, change))) return
      const { id } = await answerOf<{ id: string }>(context, bookmarks, {
        headers,
        json: { type: 'link', url: item.url, title: cut(item.title, 250), note: item.note },
      })
      if (item.tags.length > 0)
        await request(context, `${bookmarks}/${id}/tags`, {
          headers,
          json: { tags: item.tags.map((tagName) => ({ tagName })) },
        })
      await log.keep(item.id, id, '')
    },
  },
  {
    id: 'linkding',
    name: 'linkding',
    help: 'Create an API token in linkding under Settings, Integrations. It is shown only once.',
    fields: [address('https://links.example.org'), key],
    updates: true,
    async prepare(_, values) {
      // People copy what the browser shows, which is the list or the page with the token.
      const page = /([^/])\/(bookmarks(\/(archived|shared))?|settings(\/\w+)?)(\?.*)?$/
      return { ...values, url: (values.url ?? '').replace(page, '$1') }
    },
    async send(context, { url = '', key }, item, log) {
      const headers = { Authorization: `Token ${key}` }
      const bookmarks = at(url, '/api/bookmarks/')
      const known = await log.find(item.id)
      // Sending everything again would undo what the person changed there.
      const change = { headers, json: { notes: item.note ?? '' } }
      // The numbers of another server mean other bookmarks.
      const isKnown = known?.hash === url
      if (isKnown && (await changeEntry(context, `${bookmarks}${known.path}/`, change))) return
      const { id } = await answerOf<{ id?: number }>(context, bookmarks, {
        headers,
        json: {
          url: item.url,
          title: cut(item.title, 512),
          description: item.text,
          notes: item.note ?? '',
          tag_names: item.tags.map(inOneWord),
          unread: true,
        },
      })
      if (id) await log.keep(item.id, String(id), url)
    },
  },
  {
    id: 'readeck',
    name: 'Readeck',
    help: 'Create a token in Readeck under Settings, API Tokens. Your notes arrive in Readeck 0.23.2 or later.',
    fields: [address('https://read.example.org'), key],
    updates: true,
    addsTwice: true,
    async send(context, { url = '', key }, item, log) {
      const headers = bearer(key)
      const bookmarks = at(url, '/api/bookmarks')
      const known = (await log.find(item.id))?.path
      const change = { headers, json: { note: item.note ?? '' } }
      if (known && (await changeEntry(context, `${bookmarks}/${known}`, change))) return
      const answer = await request(context, bookmarks, {
        headers,
        json: { url: item.url, title: cut(item.title, 1024), labels: item.tags },
      })
      const id = answer.headers.get('bookmark-id')
      if (!id) return
      await log.keep(item.id, id, '')
      // A new bookmark takes no note, only a change does.
      if (item.note) await changeEntry(context, `${bookmarks}/${id}`, change)
    },
    async find(context, { url = '', key }, item) {
      const headers = bearer(key)
      const bookmarks = at(url, '/api/bookmarks')
      const newest = await answerOf<Saved[]>(context, `${bookmarks}?sort=-created&limit=50`, {
        headers,
      })
      const id = newest.find(({ url }) => url === item.url)?.id
      if (!id || !item.note) return id
      const { note } = await answerOf<{ note?: string }>(context, `${bookmarks}/${id}`, { headers })
      return takesNote(item, note) ? id : undefined
    },
  },
  {
    id: 'linkwarden',
    name: 'Linkwarden',
    help: 'Create a token in Linkwarden under Settings, Access Tokens.',
    fields: [{ ...address(''), value: 'https://cloud.linkwarden.app' }, key],
    updates: true,
    async send(context, { url = '', key }, item, log) {
      type Answer = { response?: { id?: number; url?: string } }
      const headers = bearer(key)
      const links = at(url, '/api/v1/links')
      const description = cut(withNote(item), 2000)
      const known = await log.find(item.id)
      // The numbers of another server mean other links. The first versions did not note which server it was.
      if (known && (known.hash === url || !known.hash)) {
        const link = `${links}/${known.path}`
        // A link of somebody else can be refused like a wrong key. Which of both it is shows when it is saved anew.
        const there = await request(context, link, { headers, expects: [401, 403, 404] })
        const response = there.ok ? parsed<Answer>(there).response : undefined
        // It wants the whole entry back and not only what is new.
        if (there.ok && (known.hash || response?.url === item.url)) {
          await request(context, link, {
            method: 'PUT',
            headers,
            json: { ...response, description },
          })
          return
        }
      }
      const { response } = await answerOf<Answer>(context, links, {
        headers,
        json: {
          url: item.url,
          name: cut(item.title, 250),
          description,
          tags: item.tags.map((name) => ({ name })),
        },
      })
      if (response?.id) await log.keep(item.id, String(response.id), url)
    },
    async find(context, { url = '', key }, item) {
      // Without words to look for, it lists the newest 50.
      const { data } = await answerOf<{ data: { links: Saved[] } }>(
        context,
        at(url, '/api/v1/search?sort=0'),
        { headers: bearer(key) },
      )
      const text = withNote({ ...item, note: undefined })
      return data.links.find(
        ({ url, description }) =>
          url === item.url && takesNote(item, description?.replace(text, '').trim()),
      )?.id
    },
  },
  {
    id: 'wallabag',
    name: 'wallabag',
    help: 'Create a client in wallabag under API clients management. It has an ID and a secret. Your notes stay in Flugpost, because wallabag only knows notes on a passage.',
    fields: [
      { ...address(''), value: 'https://app.wallabag.it' },
      { id: 'client', label: 'Client ID' },
      { id: 'secret', label: 'Client secret', secret: true },
      { id: 'user', label: 'Name' },
      { id: 'password', label: 'Password', secret: true },
    ],
    updates: true,
    async send(context, { url = '', client = '', secret = '', user = '', password = '' }, item) {
      const login = at(url, '/oauth/v2/token')
      const { access_token: token } = await answerOf<{ access_token: string }>(context, login, {
        form: {
          grant_type: 'password',
          client_id: client,
          client_secret: secret,
          username: user,
          password,
        },
      })
      await request(context, at(url, '/api/entries.json'), {
        headers: bearer(token),
        json: {
          url: item.url,
          title: item.title,
          // A comma starts the next tag there, and the names of rules have some.
          tags: item.tags.map((tag) => tag.replace(/,\s*/g, ' ')).join(','),
        },
      })
    },
  },
])
