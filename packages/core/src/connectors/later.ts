import { UserError } from '../context.ts'
import { asHtml } from './formats.ts'
import { at, basic, bearer, formOf, parsed, request } from './request.ts'
import { cut, withNote } from './texts.ts'
import type { Connector } from './types.ts'

const address = (placeholder: string) => ({ id: 'url', label: 'Address', placeholder })
const key = { id: 'key', label: 'Key', secret: true }
const suggests = { bookmarks: true }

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

/**
 * Services that keep articles for later. They get the address and load the article on their own. A later note changes the
 * entry that is there already, and what a person deleted there is saved anew.
 */
export const later: Connector[] = [
  {
    id: 'readwise',
    name: 'Readwise Reader',
    group: 'later',
    help: 'Copy the access token from this page.',
    link: 'https://readwise.io/access_token',
    fields: [key],
    suggests: { bookmarks: true, summaries: true },
    takes: ['bookmarks', 'summaries', 'alerts'],
    updates: true,
    async send(context, { key }, item, log) {
      const headers = { Authorization: `Token ${key}` }
      const known = (await log.find(item.id))?.path
      if (known) {
        const { ok } = await request(context, `https://readwise.io/api/v3/update/${known}/`, {
          method: 'PATCH',
          headers,
          // Tags would replace the ones that the person gave it there.
          json: { notes: item.note ?? '' },
          expects: 404,
        })
        if (ok) return
      }
      const answer = await request(context, 'https://readwise.io/api/v3/save/', {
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
      const { id } = parsed<{ id?: string }>(answer)
      if (id) await log.keep(item.id, id, '')
    },
  },
  {
    id: 'instapaper',
    name: 'Instapaper',
    group: 'later',
    help: 'Use the name and password of your account.',
    fields: [
      { id: 'user', label: 'E-mail or name' },
      { id: 'password', label: 'Password', secret: true, optional: true },
    ],
    suggests,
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
    group: 'later',
    help: 'Create an app on this page, open it and copy its test token.',
    link: 'https://app.raindrop.io/settings/integrations',
    fields: [{ ...key, label: 'Test token' }],
    suggests,
    updates: true,
    async send(context, { key }, item, log) {
      const address = 'https://api.raindrop.io/rest/v1/raindrop'
      const note = cut(item.note ?? '', 10_000)
      const known = (await log.find(item.id))?.path
      if (known) {
        const { ok } = await request(context, `${address}/${known}`, {
          method: 'PUT',
          headers: bearer(key),
          json: { note },
          expects: 404,
        })
        if (ok) return
      }
      const answer = await request(context, address, {
        headers: bearer(key),
        json: {
          link: item.url,
          title: cut(item.title, 1000),
          excerpt: cut(item.text, 10_000),
          note,
          tags: item.tags,
          pleaseParse: {},
        },
      })
      const { item: saved } = parsed<{ item?: { _id?: number } }>(answer)
      if (saved?._id) await log.keep(item.id, String(saved._id), '')
    },
  },
  {
    id: 'pinboard',
    name: 'Pinboard',
    group: 'later',
    help: 'Copy the API token from this page. It looks like name:1234. Everyone can see your bookmarks and notes there, unless you made them private in the settings of Pinboard.',
    link: 'https://pinboard.in/settings/password',
    fields: [{ ...key, label: 'API token' }],
    suggests,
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
      const { result_code: result } = parsed<{ result_code?: string }>(
        await request(context, `https://api.pinboard.in/v1/posts/add?${query}`, { method: 'GET' }),
      )
      // It can also answer with a success when nothing was saved.
      if (result !== 'done')
        throw new UserError(`Pinboard did not save this${result ? `: ${result}` : ''}.`)
    },
  },
  {
    id: 'karakeep',
    name: 'Karakeep',
    group: 'later',
    help: 'Create a key in Karakeep under Settings, API Keys.',
    fields: [address('https://keep.example.org'), key],
    suggests,
    updates: true,
    async send(context, { url = '', key }, item, log) {
      const headers = bearer(key)
      const known = (await log.find(item.id))?.path
      if (known) {
        const { ok } = await request(context, at(url, `/api/v1/bookmarks/${known}`), {
          method: 'PATCH',
          headers,
          json: { note: item.note ?? '' },
          expects: 404,
        })
        if (ok) return
      }
      const { id } = parsed<{ id: string }>(
        await request(context, at(url, '/api/v1/bookmarks'), {
          headers,
          json: { type: 'link', url: item.url, title: cut(item.title, 250), note: item.note },
        }),
      )
      if (item.tags.length > 0)
        await request(context, at(url, `/api/v1/bookmarks/${id}/tags`), {
          headers,
          json: { tags: item.tags.map((tagName) => ({ tagName })) },
        })
      await log.keep(item.id, id, '')
    },
  },
  {
    id: 'linkding',
    name: 'linkding',
    group: 'later',
    help: 'Create an API token in linkding under Settings, Integrations. It is shown only once.',
    fields: [address('https://links.example.org'), key],
    suggests,
    updates: true,
    async prepare(_, values) {
      // People copy what the browser shows, which is the list or the page with the token.
      const page = /([^/])\/(bookmarks(\/(archived|shared))?|settings(\/\w+)?)(\?.*)?$/
      return { ...values, url: (values.url ?? '').replace(page, '$1') }
    },
    async send(context, { url = '', key }, item, log) {
      const headers = { Authorization: `Token ${key}` }
      const known = await log.find(item.id)
      // The numbers of another server mean other bookmarks.
      if (known?.hash === url) {
        // Sending everything again would undo what the person changed there.
        const { ok } = await request(context, at(url, `/api/bookmarks/${known.path}/`), {
          method: 'PATCH',
          headers,
          json: { notes: item.note ?? '' },
          expects: 404,
        })
        if (ok) return
      }
      const answer = await request(context, at(url, '/api/bookmarks/'), {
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
      const { id } = parsed<{ id?: number }>(answer)
      if (id) await log.keep(item.id, String(id), url)
    },
  },
  {
    id: 'readeck',
    name: 'Readeck',
    group: 'later',
    help: 'Create a token in Readeck under Settings, API Tokens. Your notes arrive in Readeck 0.23.2 or later.',
    fields: [address('https://read.example.org'), key],
    suggests,
    updates: true,
    addsTwice: true,
    async send(context, { url = '', key }, item, log) {
      const headers = bearer(key)
      const write = (id: string) =>
        request(context, at(url, `/api/bookmarks/${id}`), {
          method: 'PATCH',
          headers,
          json: { note: item.note ?? '' },
          expects: 404,
        })
      const known = (await log.find(item.id))?.path
      if (known && (await write(known)).ok) return
      const answer = await request(context, at(url, '/api/bookmarks'), {
        headers,
        json: { url: item.url, title: cut(item.title, 1024), labels: item.tags },
      })
      const id = answer.headers.get('bookmark-id')
      if (!id) return
      await log.keep(item.id, id, '')
      // A new bookmark takes no note, only a change does.
      if (item.note) await write(id)
    },
  },
  {
    id: 'linkwarden',
    name: 'Linkwarden',
    group: 'later',
    help: 'Create a token in Linkwarden under Settings, Access Tokens.',
    fields: [{ ...address(''), value: 'https://cloud.linkwarden.app' }, key],
    suggests,
    updates: true,
    async send(context, { url = '', key }, item, log) {
      type Answer = { response?: { id?: number } }
      const headers = bearer(key)
      const description = cut(withNote(item), 2000)
      const known = (await log.find(item.id))?.path
      if (known) {
        const link = at(url, `/api/v1/links/${known}`)
        const there = await request(context, link, { method: 'GET', headers, expects: 404 })
        // It wants the whole entry back and not only what is new.
        if (there.ok) {
          const { response } = parsed<Answer>(there)
          await request(context, link, {
            method: 'PUT',
            headers,
            json: { ...response, description },
          })
          return
        }
      }
      const answer = await request(context, at(url, '/api/v1/links'), {
        headers,
        json: {
          url: item.url,
          name: cut(item.title, 250),
          description,
          tags: item.tags.map((name) => ({ name })),
        },
      })
      const { response } = parsed<Answer>(answer)
      if (response?.id) await log.keep(item.id, String(response.id), '')
    },
  },
  {
    id: 'wallabag',
    name: 'wallabag',
    group: 'later',
    help: 'Create a client in wallabag under API clients management. It has an ID and a secret. Your notes stay in Flugpost, because wallabag only knows notes on a passage.',
    fields: [
      { ...address(''), value: 'https://app.wallabag.it' },
      { id: 'client', label: 'Client ID' },
      { id: 'secret', label: 'Client secret', secret: true },
      { id: 'user', label: 'Name' },
      { id: 'password', label: 'Password', secret: true },
    ],
    suggests,
    updates: true,
    async send(context, { url = '', client = '', secret = '', user = '', password = '' }, item) {
      const { access_token: token } = parsed<{ access_token: string }>(
        await request(context, at(url, '/oauth/v2/token'), {
          form: {
            grant_type: 'password',
            client_id: client,
            client_secret: secret,
            username: user,
            password,
          },
        }),
      )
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
]
