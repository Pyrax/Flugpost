import { asHtml } from './formats.ts'
import { at, basic, bearer, formOf, parsed, request } from './request.ts'
import { withNote } from './texts.ts'
import type { Connector } from './types.ts'

const address = (placeholder: string) => ({ id: 'url', label: 'Address', placeholder })
const key = { id: 'key', label: 'Key', secret: true }
const suggests = { bookmarks: true }

/** Services that keep articles for later. They get the address and load the article on their own. */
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
        await request(context, `https://readwise.io/api/v3/update/${known}/`, {
          method: 'PATCH',
          headers,
          json: { notes: item.note ?? '', tags: item.tags },
        })
        return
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
      await request(context, 'https://www.instapaper.com/api/add', {
        headers: basic(user, password),
        form: { url: item.url ?? '', title: item.title, selection: withNote(item).slice(0, 1000) },
      })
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
      const known = (await log.find(item.id))?.path
      if (known) {
        await request(context, `${address}/${known}`, {
          method: 'PUT',
          headers: bearer(key),
          json: { note: item.note ?? '', tags: item.tags },
        })
        return
      }
      const answer = await request(context, address, {
        headers: bearer(key),
        json: {
          link: item.url,
          title: item.title,
          excerpt: item.text.slice(0, 10_000),
          note: item.note ?? '',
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
    help: 'Copy the API token from this page. It looks like name:1234.',
    link: 'https://pinboard.in/settings/password',
    fields: [{ ...key, label: 'API token' }],
    suggests,
    // The same address replaces the old entry there.
    updates: true,
    async send(context, { key = '' }, item) {
      const query = formOf({
        auth_token: key,
        url: item.url ?? '',
        description: item.title.slice(0, 255),
        extended: withNote(item).slice(0, 5000),
        tags: item.tags.map((tag) => tag.replace(/\s+/g, '-')).join(' '),
        format: 'json',
      })
      await request(context, `https://api.pinboard.in/v1/posts/add?${query}`, { method: 'GET' })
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
        await request(context, at(url, `/api/v1/bookmarks/${known}`), {
          method: 'PATCH',
          headers,
          json: { note: item.note ?? '' },
        })
        return
      }
      const { id } = parsed<{ id: string }>(
        await request(context, at(url, '/api/v1/bookmarks'), {
          headers,
          json: { type: 'link', url: item.url, title: item.title.slice(0, 250), note: item.note },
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
    help: 'The token is in linkding under Settings, Integrations.',
    fields: [address('https://links.example.org'), key],
    suggests,
    updates: true,
    async send(context, { url = '', key }, item) {
      await request(context, at(url, '/api/bookmarks/'), {
        headers: { Authorization: `Token ${key}` },
        json: {
          url: item.url,
          title: item.title,
          description: item.text,
          notes: item.note ?? '',
          tag_names: item.tags.map((tag) => tag.replace(/\s+/g, '-')),
          unread: true,
        },
      })
    },
  },
  {
    id: 'readeck',
    name: 'Readeck',
    group: 'later',
    help: 'Create a token in Readeck under Settings, API Tokens. Your notes stay in Flugpost, because Readeck has none.',
    fields: [address('https://read.example.org'), key],
    suggests,
    async send(context, { url = '', key }, item) {
      await request(context, at(url, '/api/bookmarks'), {
        headers: bearer(key),
        json: { url: item.url, title: item.title, labels: item.tags },
      })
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
      const known = (await log.find(item.id))?.path
      if (known) {
        const link = at(url, `/api/v1/links/${known}`)
        const { response } = parsed<Answer>(
          await request(context, link, { method: 'GET', headers }),
        )
        // It wants the whole entry back and not only what is new.
        await request(context, link, {
          method: 'PUT',
          headers,
          json: { ...response, description: withNote(item).slice(0, 2000) },
        })
        return
      }
      const answer = await request(context, at(url, '/api/v1/links'), {
        headers,
        json: {
          url: item.url,
          name: item.title.slice(0, 250),
          description: withNote(item).slice(0, 2000),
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
        json: { url: item.url, title: item.title, tags: item.tags.join(',') },
      })
    },
  },
]
