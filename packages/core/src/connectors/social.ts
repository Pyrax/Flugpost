import type { Context } from '../context.ts'
import { at, bearer, parsed, request } from './request.ts'
import { cut } from './texts.ts'
import type { Connector, Values } from './types.ts'

const key = { id: 'key', label: 'Key', secret: true }

export const social: Connector[] = [
  {
    id: 'mastodon',
    name: 'Mastodon',
    group: 'social',
    help: 'In Mastodon, create an application under Preferences, Development, with the permissions read:accounts and write:statuses. Everything you send becomes a public post.',
    fields: [
      { id: 'url', label: 'Server', placeholder: 'https://mastodon.social' },
      { ...key, label: 'Access token' },
    ],
    suggests: {},
    async check(context, { url = '', key }) {
      await request(context, at(url, '/api/v1/accounts/verify_credentials'), {
        method: 'GET',
        headers: bearer(key),
      })
    },
    async send(context, { url = '', key }, item) {
      const text = item.note || item.title
      await request(context, at(url, '/api/v1/statuses'), {
        headers: bearer(key),
        json: { status: [cut(text, 440), item.url].filter(Boolean).join('\n\n') },
      })
    },
  },
  {
    id: 'bluesky',
    name: 'Bluesky',
    group: 'social',
    help: 'Create an app password on this page. Everything you send becomes a public post.',
    link: 'https://bsky.app/settings/app-passwords',
    fields: [
      { id: 'user', label: 'Handle', placeholder: 'name.bsky.social' },
      { id: 'password', label: 'App password', secret: true },
    ],
    suggests: {},
    async check(context, values) {
      await signInToBluesky(context, values)
    },
    async send(context, values, item) {
      const { accessJwt, did } = await signInToBluesky(context, values)
      await request(context, `${bluesky}/com.atproto.repo.createRecord`, {
        headers: bearer(accessJwt),
        json: {
          repo: did,
          collection: 'app.bsky.feed.post',
          record: {
            $type: 'app.bsky.feed.post',
            text: cut(item.note || item.title, 290),
            createdAt: new Date(context.now()).toISOString(),
            embed: item.url
              ? {
                  $type: 'app.bsky.embed.external',
                  external: { uri: item.url, title: item.title, description: cut(item.text, 280) },
                }
              : undefined,
          },
        },
      })
    },
  },
]

const bluesky = 'https://bsky.social/xrpc'

const signInToBluesky = async (context: Context, { user = '', password }: Values) =>
  parsed<{ accessJwt: string; did: string }>(
    await request(context, `${bluesky}/com.atproto.server.createSession`, {
      json: { identifier: user.trim().replace(/^@/, ''), password },
    }),
  )
