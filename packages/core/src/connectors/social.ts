import { complete } from '../address.ts'
import { type Context, UserError } from '../context.ts'
import { isSame } from './repeats.ts'
import { answerOf, at, bearer, formOf, request } from './request.ts'
import { cut, paragraphs, withoutCalls } from './texts.ts'
import { inGroup, key, type Values } from './types.ts'

/** People copy the address of their profile, but the API is always at the start of the server. */
const mastodonAt = (url: string, path: string) => at(new URL(complete(url)).origin, path)

/** Changing the permissions of an application makes a new token, so that one has to be copied again. */
async function checkScopes(context: Context, url: string, headers: Record<string, string>) {
  // Older servers do not tell the permissions. Then the first post shows whether they are enough.
  const address = mastodonAt(url, '/api/v1/apps/verify_credentials')
  const scopes = await answerOf<{ scopes?: string[] | null }>(context, address, { headers })
    .then((application) => application.scopes)
    .catch(() => undefined)
  if (scopes?.length && !scopes.includes('write') && !scopes.includes('write:statuses'))
    throw new UserError(
      'This token cannot write posts. Give your application the permission write:statuses and copy its access token again.',
    )
}

export const social = inGroup({ group: 'social', suggests: {} }, [
  {
    id: 'mastodon',
    name: 'Mastodon',
    help: 'In Mastodon, create an application under Preferences, Development, with the permissions read:accounts and write:statuses. Everything you send becomes a public post.',
    fields: [
      { id: 'url', label: 'Server', placeholder: 'https://mastodon.social' },
      { ...key, label: 'Access token' },
    ],
    async check(context, { url = '', key }) {
      const headers = bearer(key)
      // A web page that answers instead of the API is no answer.
      await answerOf(context, mastodonAt(url, '/api/v1/accounts/verify_credentials'), { headers })
      await checkScopes(context, url, headers)
    },
    async send(context, { url = '', key }, item) {
      // A name in a title would notify whoever has it on this server. In a note, the person meant it.
      const text = item.note || withoutCalls(item.title)
      const status = paragraphs(cut(text, 440), item.url)
      await request(context, mastodonAt(url, '/api/v1/statuses'), {
        headers: { ...bearer(key), 'Idempotency-Key': item.delivery },
        json: { status },
      })
    },
    // Mastodon forgets the id after an hour, and the pause between two tries can be longer.
    async find(context, { url = '', key }, item) {
      type Status = { content: string; created_at: string }
      const read = <T>(path: string, headers = {}) =>
        answerOf<T>(context, mastodonAt(url, `/api/v1/accounts/${path}`), { headers })
      const { id } = await read<{ id: string }>('verify_credentials', bearer(key))
      // Everybody may read these, but not with a token that has no permission for it.
      const statuses = await read<Status[]>(`${id}/statuses?limit=20`)
      return statuses.find(({ content: text, created_at: time }) =>
        isSame(item, { title: item.title, text, time }),
      )
    },
  },
  {
    id: 'bluesky',
    name: 'Bluesky',
    help: 'Create an app password on this page. Everything you send becomes a public post. Name your server only if your account is not at Bluesky itself.',
    link: 'https://bsky.app/settings/app-passwords',
    fields: [
      { id: 'user', label: 'Handle', placeholder: 'name.bsky.social' },
      { id: 'password', label: 'App password', secret: true },
      { id: 'url', label: 'Server', optional: true, placeholder: 'https://bsky.social' },
    ],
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
          rkey: recordOf(item.delivery),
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
    // A second post with the same key is refused.
    async find(context, values, item) {
      const { did } = await signInToBluesky(context, values)
      const post = { repo: did, collection: 'app.bsky.feed.post', rkey: recordOf(item.delivery) }
      return answerOf(context, `${blueskyAt(values, 'repo.getRecord')}?${formOf(post)}`)
    },
  },
])

/** The key of a post has to look like a time, in digits without 0, 1, 8 and 9. This is always one in 2024. */
const recordOf = (delivery: string) =>
  `3k${delivery.slice(0, 11).replace(/[0189]/g, (digit) => ({ 0: 'g', 1: 'h', 8: 'i' })[digit] ?? 'j')}`

const blueskyAt = ({ url }: Values, method: string) =>
  at(url || 'https://bsky.social', `/xrpc/com.atproto.${method}`)

const signInToBluesky = (context: Context, values: Values) =>
  answerOf<{ accessJwt: string; did: string }>(context, blueskyAt(values, 'server.createSession'), {
    json: {
      identifier: (values.user ?? '').trim().replace(/^@/, ''),
      password: values.password,
    },
  })
