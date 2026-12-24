import { UserError } from '../context.ts'
import { newId } from '../id.ts'
import { asGoogleChat, asHtml, asSlack, asTelegram, withoutHeadings } from './formats.ts'
import { at, basic, bearer, parsed, pick, request } from './request.ts'
import { bodyOf, cut, linked, markdownOf, messageOf, plain, withoutSigns } from './texts.ts'
import type { Connector } from './types.ts'

const suggests = { alerts: true, summaries: true }
const key = { id: 'key', label: 'Key', secret: true }
const webhook = { id: 'url', label: 'Webhook address', secret: true }

export const chats: Connector[] = [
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
]
