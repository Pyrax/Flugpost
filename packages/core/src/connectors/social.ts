import { complete } from '../address.ts'
import { type Context, UserError } from '../context.ts'
import { hashId } from '../id.ts'
import { at, bearer, parsed, request } from './request.ts'
import { cut, withoutCalls } from './texts.ts'
import type { Connector, Values } from './types.ts'

const key = { id: 'key', label: 'Key', secret: true }

/** People copy the address of their profile, but the API is always at the start of the server. */
const mastodonAt = (url: string, path: string) => at(new URL(complete(url)).origin, path)

/** Changing the permissions of an application makes a new token, so that one has to be copied again. */
async function checkScopes(context: Context, url: string, headers: Record<string, string>) {
  // Older servers do not tell the permissions. Then the first post shows whether they are enough.
  const { scopes } = await request(context, mastodonAt(url, '/api/v1/apps/verify_credentials'), {
    method: 'GET',
    headers,
  })
    .then((response) => parsed<{ scopes?: string[] | null }>(response) ?? {})
    .catch(() => ({ scopes: undefined }))
  if (scopes?.length && !scopes.includes('write') && !scopes.includes('write:statuses'))
    throw new UserError(
      'This token cannot write posts. Give your application the permission write:statuses and copy its access token again.',
    )
}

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
      const headers = bearer(key)
      // A web page that answers instead of the API is no answer.
      parsed(
        await request(context, mastodonAt(url, '/api/v1/accounts/verify_credentials'), {
          method: 'GET',
          headers,
        }),
      )
      await checkScopes(context, url, headers)
    },
    async send(context, { url = '', key }, item) {
      // A name in a title would notify whoever has it on this server. In a note, the person meant it.
      const text = item.note || withoutCalls(item.title)
      const status = [cut(text, 440), item.url].filter(Boolean).join('\n\n')
      await request(context, mastodonAt(url, '/api/v1/statuses'), {
        // When only the answer got lost, the next try must not post it a second time.
        headers: { ...bearer(key), 'Idempotency-Key': hashId(status) },
        json: { status },
      })
    },
  },
  {
    id: 'bluesky',
    name: 'Bluesky',
    group: 'social',
    help: 'Create an app password on this page. Everything you send becomes a public post. Name your server only if your account is not at Bluesky itself.',
    link: 'https://bsky.app/settings/app-passwords',
    fields: [
      { id: 'user', label: 'Handle', placeholder: 'name.bsky.social' },
      { id: 'password', label: 'App password', secret: true },
      { id: 'url', label: 'Server', optional: true, placeholder: 'https://bsky.social' },
    ],
    suggests: {},
    async check(context, values) {
      await signInToBluesky(context, values)
    },
    async send(context, values, item) {
      const { accessJwt, did } = await signInToBluesky(context, values)
      await request(context, blueskyAt(values, 'repo.createRecord'), {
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

const blueskyAt = ({ url }: Values, method: string) =>
  at(url || 'https://bsky.social', `/xrpc/com.atproto.${method}`)

const signInToBluesky = async (context: Context, values: Values) =>
  parsed<{ accessJwt: string; did: string }>(
    await request(context, blueskyAt(values, 'server.createSession'), {
      json: {
        identifier: (values.user ?? '').trim().replace(/^@/, ''),
        password: values.password,
      },
    }),
  )
