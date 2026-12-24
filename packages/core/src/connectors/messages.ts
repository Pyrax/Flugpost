import { complete } from '../address.ts'
import { type Context, UserError } from '../context.ts'
import { newId } from '../id.ts'
import { asGoogleChat, asHtml, asSlack, asTelegram, asText, withoutHeadings } from './formats.ts'
import { mailOf } from './mail.ts'
import {
  asMarkdown,
  at,
  basic,
  bearer,
  cut,
  ifShort,
  linked,
  linkOf,
  parsed,
  pick,
  plain,
  request,
  said,
} from './request.ts'
import type { Connector, Item, Values } from './types.ts'

const suggests = { alerts: true, summaries: true }

/** For the small space of a notification. A summary begins with what matters most, and a tap opens the rest. */
const shortOf = (item: Item, length: number) =>
  cut(item.kind === 'summary' ? asText(item.markdown) : said(item), length) || item.title
const key = { id: 'key', label: 'Key', secret: true }
const webhook = { id: 'url', label: 'Webhook address', secret: true }

/** What a chat shows below the linked title. Articles are short here, because everyone can open them. */
const bodyOf = (item: Item, length: number) =>
  cut(item.kind === 'summary' ? item.markdown : said(item), length)

/** The same with its linked title above, as Markdown that is then written the way a chat wants it. */
const messageOf = (item: Item, length: number) => {
  const title = withoutSigns(item.title)
  return `**${item.url ? `[${title}](<${item.url}>)` : title}**\n\n${markdownOf(item, length)}`
}

/** The text of an article is no Markdown, so its signs must not turn into any. */
const markdownOf = (item: Item, length: number) =>
  item.kind === 'summary'
    ? cut(item.markdown, length)
    : withoutSigns(cut(said(item), length)).replace(/\n/g, '  \n')

const withoutSigns = (text: string) => text.replace(/[\\`*_[\]<>#~|&]/g, '\\$&')

export const messages: Connector[] = [
  {
    id: 'telegram',
    name: 'Telegram',
    group: 'chat',
    help: 'Write /newbot to @BotFather in Telegram and copy the token it answers with. Then send your new bot any message, so Flugpost finds the chat.',
    link: 'https://t.me/BotFather',
    fields: [
      { ...key, label: 'Token of the bot' },
      { id: 'chat', label: 'Chat ID', optional: true, placeholder: 'Found on its own' },
    ],
    suggests,
    async prepare(context, values) {
      if (values.chat) return values
      type Update = Record<string, { chat?: { id: number } } | undefined>
      const { result } = parsed<{ result?: Update[] }>(
        await request(context, `https://api.telegram.org/bot${values.key}/getUpdates`),
      )
      const chat = result
        ?.flatMap((update) => Object.values(update).map((entry) => entry?.chat?.id))
        .findLast(Boolean)
      if (!chat) throw new UserError('Send your bot a message in Telegram first, then try again.')
      return { ...values, chat: String(chat) }
    },
    async send(context, { key, chat }, item) {
      await request(context, `https://api.telegram.org/bot${key}/sendMessage`, {
        json: {
          chat_id: chat,
          parse_mode: 'HTML',
          text: asTelegram(messageOf(item, 3300)),
          link_preview_options: { is_disabled: item.kind === 'summary' },
        },
      })
    },
  },
  {
    id: 'discord',
    name: 'Discord',
    group: 'chat',
    help: 'Open the settings of a channel, then Integrations, Webhooks. Create one and copy its address.',
    fields: [{ ...webhook, placeholder: 'https://discord.com/api/webhooks/…' }],
    suggests,
    async send(context, { url = '' }, item) {
      await request(context, url, {
        json: {
          username: 'Flugpost',
          // Nobody is called by a name that happens to be in an article.
          allowed_mentions: { parse: [] },
          embeds: [
            {
              title: cut(item.title, 250),
              url: item.url ?? undefined,
              description: bodyOf(item, 4000),
              image: item.image ? { url: item.image } : undefined,
            },
          ],
        },
      })
    },
  },
  {
    id: 'slack',
    name: 'Slack',
    group: 'chat',
    help: 'Create an app on this page, switch on Incoming Webhooks and add one to a channel.',
    link: 'https://api.slack.com/apps',
    fields: [{ ...webhook, placeholder: 'https://hooks.slack.com/services/…' }],
    suggests,
    async send(context, { url = '' }, item) {
      await request(context, url, {
        json: { text: asSlack(messageOf(item, 3000)), unfurl_links: false },
      })
    },
  },
  {
    id: 'teams',
    name: 'Microsoft Teams',
    group: 'chat',
    help: 'Open the menu of a channel, choose Workflows and the template for webhook requests. Copy the address it shows.',
    fields: [{ ...webhook, placeholder: 'https://…' }],
    suggests,
    async send(context, { url = '' }, item) {
      await request(context, url, {
        json: {
          type: 'message',
          attachments: [
            {
              contentType: 'application/vnd.microsoft.card.adaptive',
              contentUrl: null,
              content: {
                $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
                type: 'AdaptiveCard',
                version: '1.4',
                body: [
                  {
                    type: 'TextBlock',
                    text: item.title,
                    weight: 'Bolder',
                    size: 'Medium',
                    wrap: true,
                  },
                  {
                    type: 'TextBlock',
                    text: withoutHeadings(bodyOf(item, 5000)) || ' ',
                    wrap: true,
                  },
                ],
                actions: item.url
                  ? [{ type: 'Action.OpenUrl', title: 'Read the article', url: item.url }]
                  : [],
              },
            },
          ],
        },
      })
    },
  },
  {
    id: 'mattermost',
    name: 'Mattermost or Rocket.Chat',
    group: 'chat',
    help: 'Create an incoming webhook under Integrations and copy its address.',
    fields: [{ ...webhook, placeholder: 'https://chat.example.org/hooks/…' }],
    suggests,
    async send(context, { url = '' }, item) {
      await request(context, url, {
        json: { username: 'Flugpost', text: `**${linked(item)}**\n${bodyOf(item, 4000)}` },
      })
    },
  },
  {
    id: 'google-chat',
    name: 'Google Chat',
    group: 'chat',
    help: 'Open a space, then Apps & integrations, Webhooks. Create one and copy its address.',
    fields: [{ ...webhook, placeholder: 'https://chat.googleapis.com/v1/spaces/…' }],
    suggests,
    async send(context, { url = '' }, item) {
      await request(context, url, {
        json: { text: asGoogleChat(messageOf(item, 3500)) },
      })
    },
  },
  {
    id: 'nextcloud-talk',
    name: 'Nextcloud Talk',
    group: 'chat',
    help: 'Copy the link of a conversation, and create an app password in Nextcloud under Settings, Security. Messages come from this account, so one of its own for Flugpost is best.',
    fields: [
      {
        id: 'room',
        label: 'Link of the conversation',
        placeholder: 'https://cloud.example.org/call/…',
      },
      { id: 'user', label: 'User name' },
      { id: 'password', label: 'App password', secret: true },
    ],
    suggests,
    async prepare(_, values) {
      const [, server, room] =
        /^(https?:\/\/.+?)(?:\/index\.php)?\/call\/(\w+)/.exec(values.room ?? '') ?? []
      if (!room) throw new UserError('This is not the link of a conversation in Nextcloud Talk.')
      return { ...values, url: `${server}/ocs/v2.php/apps/spreed/api/v1/chat/${room}` }
    },
    async send(context, { url = '', user, password }, item) {
      await request(context, url, {
        headers: {
          ...basic(user, password),
          'OCS-APIRequest': 'true',
          Accept: 'application/json',
        },
        json: { message: messageOf(item, 8000) },
      })
    },
  },
  {
    id: 'lark',
    name: 'Lark or Feishu',
    group: 'chat',
    help: 'Open the settings of a group, add a custom bot under Bots and copy its webhook address.',
    fields: [{ ...webhook, placeholder: 'https://open.larksuite.com/open-apis/bot/v2/hook/…' }],
    suggests,
    async send(context, { url = '' }, item) {
      const answer = await request(context, url, {
        json: {
          msg_type: 'interactive',
          card: {
            schema: '2.0',
            header: { title: { tag: 'plain_text', content: cut(item.title, 200) } },
            body: {
              elements: [
                {
                  tag: 'markdown',
                  content: [
                    markdownOf(item, 4000),
                    item.url && `[${withoutSigns(item.outlet ?? 'Read')}](${item.url})`,
                  ]
                    .filter(Boolean)
                    .join('\n\n'),
                },
              ],
            },
          },
        },
      })
      // Errors arrive as a success with a number.
      const { code, msg } = parsed<{ code?: number; msg?: string }>(answer)
      if (code) throw new UserError(`Lark did not take the message: ${msg}`)
    },
  },
  {
    id: 'matrix',
    name: 'Matrix (Element)',
    group: 'chat',
    help: 'Use an account for your bot and invite it into the room first. The password is only used once, to sign in, and is not kept. An access token from Element runs out after minutes on matrix.org and other servers with the new sign-in.',
    fields: [
      { id: 'url', label: 'Home server', value: 'https://matrix.org' },
      { id: 'user', label: 'User name', optional: true, placeholder: '@news-bot:matrix.org' },
      { id: 'password', label: 'Password', secret: true, optional: true },
      { ...key, label: 'Or an access token', optional: true },
      { id: 'room', label: 'Room', placeholder: '#news:matrix.org' },
    ],
    suggests,
    async prepare(context, values) {
      const { url = '', user, password, room = '' } = values
      let { key } = values
      if (user && password) {
        const answer = await request(context, at(url, '/_matrix/client/v3/login'), {
          json: {
            type: 'm.login.password',
            identifier: { type: 'm.id.user', user },
            password,
            initial_device_display_name: 'Flugpost',
          },
        })
        key = parsed<{ access_token: string }>(answer).access_token
      }
      if (!key) throw new UserError('Enter a user name and password, or an access token.')
      // Joining works for names and for ids, and changes nothing for someone who is inside already.
      const { room_id: id } = parsed<{ room_id: string }>(
        await request(context, at(url, `/_matrix/client/v3/join/${encodeURIComponent(room)}`), {
          headers: bearer(key),
          json: {},
        }),
      )
      return { ...values, key, password: '', room: id }
    },
    async send(context, { url = '', key, room = '' }, item) {
      const path = `/_matrix/client/v3/rooms/${encodeURIComponent(room)}/send/m.room.message/${newId(context.now())}`
      await request(context, at(url, path), {
        method: 'PUT',
        headers: bearer(key),
        json: {
          msgtype: 'm.text',
          body: `${item.title}\n${plain(item)}`,
          format: 'org.matrix.custom.html',
          formatted_body: asHtml(messageOf(item, 6000)),
        },
      })
    },
  },
  {
    id: 'zulip',
    name: 'Zulip',
    group: 'chat',
    help: 'Create a bot in Zulip under Personal settings, Bots, of the type Incoming webhook. Copy its email address and its key.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://company.zulipchat.com' },
      { id: 'user', label: 'Email address of the bot' },
      key,
      { id: 'channel', label: 'Channel', placeholder: 'news' },
      { id: 'topic', label: 'Topic', value: 'Flugpost' },
    ],
    suggests,
    async send(context, { url = '', user, key, channel = '', topic = '' }, item) {
      const content = `**${linked(item)}**\n${bodyOf(item, 9000)}`
      await request(context, at(url, '/api/v1/messages'), {
        headers: basic(user, key),
        form: { type: 'stream', to: channel.replace(/^#/, ''), topic, content },
      })
    },
  },
  {
    id: 'webex',
    name: 'Webex',
    group: 'chat',
    help: 'Create a bot on this page, copy its access token and add the bot to the space.',
    link: 'https://developer.webex.com/my-apps/new/bot',
    fields: [
      { ...key, label: 'Access token of the bot' },
      { id: 'room', label: 'Name of the space' },
    ],
    suggests,
    async prepare(context, values) {
      const { items } = parsed<{ items: { id: string; title: string }[] }>(
        await request(context, 'https://webexapis.com/v1/rooms?max=500', {
          method: 'GET',
          headers: bearer(values.key),
        }),
      )
      const room = pick(items, values.room, ({ title }) => title)
      if (!room) throw new UserError('The bot is in no space with this name.')
      return { ...values, roomId: room.id }
    },
    async send(context, { key, roomId }, item) {
      await request(context, 'https://webexapis.com/v1/messages', {
        headers: bearer(key),
        json: { roomId, markdown: `**${linked(item)}**\n\n${bodyOf(item, 6000)}` },
      })
    },
  },
  {
    id: 'signal',
    name: 'Signal',
    group: 'chat',
    help: 'Needs signal-cli-rest-api on a computer of yours, linked to a number.',
    link: 'https://github.com/bbernhard/signal-cli-rest-api',
    fields: [
      { id: 'url', label: 'Address', value: 'http://127.0.0.1:8080' },
      { id: 'from', label: 'Number it sends from', placeholder: '+49…' },
      { id: 'to', label: 'Number or group that receives', placeholder: '+49…' },
    ],
    suggests,
    async send(context, { url = '', from, to }, item) {
      await request(context, at(url, '/v2/send'), {
        json: { number: from, recipients: [to], message: `${item.title}\n${plain(item)}` },
      })
    },
  },
  {
    id: 'email',
    name: 'Email',
    group: 'push',
    help: 'Summaries arrive as a newsletter, alerts as a short mail. Many services also have an address that takes mails, such as Kindle or Evernote.',
    fields: [{ id: 'to', label: 'Email address', placeholder: 'name@example.org' }],
    suggests,
    isAvailable: ({ host }) => Boolean(host.sendMail),
    async prepare(_, values) {
      if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(values.to ?? ''))
        throw new UserError('Enter an email address.')
      return values
    },
    async send(context, { to = '' }, item) {
      try {
        await context.host.sendMail?.(to, mailOf(item, context.host.url))
      } catch (error) {
        throw new UserError(
          `The mail server refused this: ${error instanceof Error ? error.message : error}`,
        )
      }
    },
  },
  {
    id: 'ntfy',
    name: 'ntfy',
    group: 'push',
    help: 'A free app for phones that receives messages from any program. Subscribe to a topic in it and enter the same here. Choose a name that nobody guesses.',
    link: 'https://ntfy.sh',
    fields: [
      {
        id: 'url',
        label: 'Address of the topic',
        placeholder: 'https://ntfy.sh/…',
        isPrivate: true,
      },
      { ...key, label: 'Access token', optional: true },
    ],
    suggests: { alerts: true, news: true, summaries: true },
    async send(context, { url = '', key }, item) {
      const { origin, pathname } = new URL(at(url, ''))
      const topic = pathname.split('/').filter(Boolean).at(-1)
      if (!topic) throw new UserError('Enter the address with the topic, such as ntfy.sh/news-7f3.')
      await request(context, origin, {
        headers: key ? bearer(key) : {},
        json: {
          topic,
          title: item.title,
          message: shortOf(item, 1200),
          click: linkOf(item, context),
          priority: item.kind === 'alert' ? 4 : 3,
        },
      })
    },
  },
  {
    id: 'pushover',
    name: 'Pushover',
    group: 'push',
    help: 'This page shows your user key. Create an application there to get a token.',
    link: 'https://pushover.net',
    fields: [
      { id: 'user', label: 'User key', secret: true },
      { ...key, label: 'Token of the application' },
    ],
    suggests: { alerts: true },
    async send(context, { user, key }, item) {
      await request(context, 'https://api.pushover.net/1/messages.json', {
        json: {
          token: key,
          user,
          title: cut(item.title, 240),
          message: shortOf(item, 900),
          url: ifShort(linkOf(item, context), 512),
          url_title: item.url ? 'Read the article' : undefined,
        },
      })
    },
  },
  {
    id: 'pushbullet',
    name: 'Pushbullet',
    group: 'push',
    help: 'Create an access token on this page.',
    link: 'https://www.pushbullet.com/#settings/account',
    fields: [{ ...key, label: 'Access token' }],
    suggests: { alerts: true },
    async send(context, { key = '' }, item) {
      const { title, url } = item
      await request(context, 'https://api.pushbullet.com/v2/pushes', {
        headers: { 'Access-Token': key },
        json: {
          type: url ? 'link' : 'note',
          title,
          body: shortOf(item, 1000),
          url: url ?? undefined,
        },
      })
    },
  },
  {
    id: 'bark',
    name: 'Bark',
    group: 'push',
    help: 'A free app for iPhones. Copy the address it shows, with your key in it.',
    link: 'https://apps.apple.com/app/id1403753865',
    fields: [{ ...webhook, label: 'Address from the app', placeholder: 'https://api.day.app/…' }],
    suggests,
    async prepare(_, values) {
      const [, server, device] = /^(https?:\/\/[^/]+)\/([\w-]{8,})/.exec(values.url ?? '') ?? []
      if (!device) throw new UserError('Copy the whole address, with the key at its end.')
      return { ...values, server: `${server}/push`, device }
    },
    async send(context, { server = '', device }, item) {
      await request(context, server, {
        json: {
          device_key: device,
          title: item.title,
          body: shortOf(item, 1000),
          url: item.url ?? undefined,
          group: 'Flugpost',
          level: item.kind === 'alert' ? 'timeSensitive' : 'active',
        },
      })
    },
  },
  {
    id: 'gotify',
    name: 'Gotify',
    group: 'push',
    help: 'Create an application in Gotify under Apps and copy its token.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://gotify.example.org' },
      { ...key, label: 'Token' },
    ],
    suggests: { alerts: true },
    async send(context, { url = '', key = '' }, item) {
      await request(context, at(url, '/message'), {
        headers: { 'X-Gotify-Key': key },
        json: {
          title: item.title,
          message: plain(item, 2000),
          priority: item.kind === 'alert' ? 8 : 4,
          extras: { 'client::notification': { click: { url: linkOf(item, context) } } },
        },
      })
    },
  },
  {
    id: 'home-assistant',
    name: 'Home Assistant',
    group: 'push',
    help: 'Sends a notification to your phones. Create a long-lived access token in your profile, under Security.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'http://homeassistant.local:8123' },
      { ...key, label: 'Access token' },
      { id: 'service', label: 'Service', value: 'notify' },
    ],
    suggests: { alerts: true },
    async send(context, { url = '', key, service = 'notify' }, item) {
      const name = service.replace(/^notify\./, '')
      await request(context, at(url, `/api/services/notify/${encodeURIComponent(name)}`), {
        headers: bearer(key),
        json: {
          title: item.title,
          message: shortOf(item, 1000),
          data: { url: linkOf(item, context), clickAction: linkOf(item, context) },
        },
      })
    },
  },
  {
    id: 'apprise',
    name: 'Apprise',
    group: 'push',
    help: 'Reaches over 100 more services through an Apprise server of yours. Enter the address of a saved configuration.',
    link: 'https://github.com/caronc/apprise-api',
    fields: [
      {
        id: 'url',
        label: 'Address',
        placeholder: 'http://apprise.local:8000/notify/flugpost',
        isPrivate: true,
      },
      { id: 'tag', label: 'Tag', optional: true },
    ],
    suggests: { alerts: true },
    async send(context, { url = '', tag }, item) {
      await request(context, at(url, ''), {
        json: {
          title: item.title,
          body: [bodyOf(item, 4000), item.url].filter(Boolean).join('\n\n') || item.title,
          type: item.kind === 'alert' ? 'warning' : 'info',
          format: 'markdown',
          ...(tag ? { tag } : {}),
        },
      })
    },
  },
]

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

/** Sends everything as JSON with its Markdown. What happens then is up to the program at that address. */
const hook = (about: {
  id: string
  name: string
  help: string
  link?: string
  placeholder?: string
}): Connector => ({
  ...about,
  group: 'more',
  fields: [
    { ...webhook, label: 'Address', placeholder: about.placeholder ?? 'https://' },
    { id: 'secret', label: 'Bearer token', secret: true, optional: true },
  ],
  suggests: { bookmarks: true, summaries: true, alerts: true },
  updates: true,
  async send(context, { url = '', secret }, { file, markdown, publishedAt, ...item }) {
    // Some services insist on the slash at the end.
    await request(context, complete(url), {
      headers: secret ? bearer(secret) : {},
      json: {
        ...item,
        markdown: file?.content ?? markdown,
        publishedAt: publishedAt ? new Date(publishedAt).toISOString() : undefined,
        path: file?.path,
      },
    })
  },
})

export const more: Connector[] = [
  hook({
    id: 'n8n',
    name: 'n8n',
    help: 'Start a workflow with a Webhook node, set its method to POST and copy the production address. The workflow has to be active.',
    placeholder: 'https://n8n.example.org/webhook/…',
  }),
  hook({
    id: 'zapier',
    name: 'Zapier',
    help: 'Start a Zap with Webhooks by Zapier and the event Catch Hook, and copy its address. Zapier reaches thousands of apps, such as Google Sheets, OneNote and Evernote.',
    link: 'https://zapier.com/apps/webhook/integrations',
    placeholder: 'https://hooks.zapier.com/hooks/catch/…',
  }),
  hook({
    id: 'make',
    name: 'Make',
    help: 'Start a scenario with the module Webhooks, Custom webhook, and copy its address.',
    placeholder: 'https://hook.eu2.make.com/…',
  }),
  hook({
    id: 'power-automate',
    name: 'Power Automate',
    help: 'Start a flow with the trigger When an HTTP request is received, let anyone trigger it, and copy its address after saving. It reaches Outlook, OneNote, Microsoft To Do, Excel and SharePoint.',
    link: 'https://make.powerautomate.com',
    placeholder: 'https://…/workflows/…',
  }),
  hook({
    id: 'webhook',
    name: 'Webhook',
    help: 'Sends everything as JSON with its Markdown to any address, for example to Node-RED, Huginn, Activepieces or a script.',
  }),
  {
    id: 'api',
    name: 'Any other service',
    group: 'more',
    help: 'For everything with an API that is not in this list. Write the request the way the service wants it, as JSON or as a form such as title={title}&link={url}. These words are replaced: {title}, {url}, {text}, {markdown}, {note}, {outlet}, {tags} and {date}.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://api.example.com/items' },
      { id: 'method', label: 'Method', value: 'POST' },
      {
        id: 'header',
        label: 'Headers, one on each line',
        isPrivate: true,
        isLong: true,
        optional: true,
        placeholder: 'Authorization: Bearer 1234',
      },
      {
        id: 'body',
        label: 'Content',
        isLong: true,
        optional: true,
        value: '{\n  "title": "{title}",\n  "link": "{url}",\n  "text": "{markdown}"\n}',
      },
    ],
    suggests: {},
    async prepare(_, values) {
      const method = values.method?.trim().toUpperCase() ?? ''
      if (!methods.includes(method as Method))
        throw new UserError(`The method is one of ${methods.join(', ')}.`)
      if (linesOf(values.header).some((line) => !/^[\w-]+:\s*\S/.test(line)))
        throw new UserError('Write each header as a name, a colon and its value.')
      if (isJson(values.body)) {
        try {
          JSON.parse(fill(values.body ?? '', () => ''))
        } catch {
          throw new UserError('The content is not valid JSON. Put every {word} in quotation marks.')
        }
      }
      return { ...values, method }
    },
    async send(context, { url = '', method, header = '', body = '' }, item) {
      const words: Record<string, string> = {
        title: item.title,
        url: item.url ?? '',
        text: item.text,
        markdown: asMarkdown(item),
        note: item.note ?? '',
        outlet: item.outlet ?? '',
        tags: item.tags.join(', '),
        date: new Date(item.publishedAt ?? context.now()).toISOString(),
      }
      // Inside JSON a quotation mark or a line break in a title would end the text.
      const quoted = isJson(body)
        ? (text: string) => JSON.stringify(text).slice(1, -1)
        : isForm(body)
          ? encodeURIComponent
          : String
      const type = isJson(body)
        ? 'application/json'
        : isForm(body)
          ? 'application/x-www-form-urlencoded'
          : 'text/plain; charset=utf-8'
      const headers = linesOf(header).map((line) => {
        const colon = line.indexOf(':')
        return [line.slice(0, colon), line.slice(colon + 1).trim()]
      })
      await request(
        context,
        complete(fill(url.trim(), (name) => encodeURIComponent(words[name] ?? ''))),
        {
          method: method as Method,
          headers: {
            ...(body && !/^content-type:/im.test(header) ? { 'Content-Type': type } : {}),
            ...Object.fromEntries(headers),
          },
          body:
            method === 'GET'
              ? undefined
              : fill(isForm(body) ? body.trim().replace(/ /g, '+') : body, (name) =>
                  quoted(words[name] ?? ''),
                ),
        },
      )
    },
  },
  {
    id: 'ifttt',
    name: 'IFTTT',
    group: 'more',
    help: 'Create an applet with "Receive a web request with a JSON payload" and enter the name of its event. This page shows the key under Documentation.',
    link: 'https://ifttt.com/maker_webhooks',
    fields: [{ id: 'event', label: 'Event', value: 'flugpost' }, { ...key }],
    suggests: { bookmarks: true },
    async send(context, { event = '', key }, item) {
      const { title, url, text, tags, outlet } = item
      await request(
        context,
        `https://maker.ifttt.com/trigger/${encodeURIComponent(event)}/json/with/key/${key}`,
        { json: { title, url, text, tags, outlet } },
      )
    },
  },
]

const methods = ['POST', 'PUT', 'PATCH', 'GET'] as const
type Method = (typeof methods)[number]

const isJson = (body = '') => /^\s*[[{]\s*["{[\]}]/.test(body)

const isForm = (body = '') =>
  body
    .trim()
    .split('&')
    .every((part) => /^[\w.[\]-]+=.*$/.test(part))
const linesOf = (text = '') => text.split('\n').filter((line) => line.trim())

/** Replaces words such as {title}. Everything else in braces stays, because JSON has them too. */
const fill = (text: string, wordOf: (name: string) => string) =>
  text.replace(/\{(title|url|text|markdown|note|outlet|tags|date)\}/g, (_, name) => wordOf(name))
