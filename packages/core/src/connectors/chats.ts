import { complete } from '../address.ts'
import { type Context, UserError } from '../context.ts'
import { isAtHome } from '../http.ts'
import { asGoogleChat, asHtml, asSlack, asTelegram, withoutHeadings } from './formats.ts'
import { uuidOf } from './repeats.ts'
import { answerOf, ask, at, basic, bearer, parsed, pick, refusal, request } from './request.ts'
import {
  bodyOf,
  chatBodyOf,
  cut,
  cutBytes,
  ifShort,
  linked,
  markdownOf,
  messageOf,
  paragraphs,
  plain,
  withoutCalls,
  withoutSigns,
} from './texts.ts'
import { inGroup, key, type Values, webhook } from './types.ts'

/** Element copies a room as https://matrix.to/#/!id:server?via=server, and shows it as https://app.element.io/#/room/#name:server. */
const roomOf = (text: string) => {
  const [, name] = /^https?:\/\/[^#]+#\/(?:room\/)?([^/?]+)/i.exec(text) ?? []
  return name ? decodeURIComponent(name) : text
}

/** A home server often runs elsewhere than its name says, such as matrix.example.org for example.org, and tells where. */
async function homeOf(context: Context, url: string): Promise<string> {
  const typed = complete(url)
  if (isAtHome(typed)) return url
  try {
    const answer = await ask(context, new URL('/.well-known/matrix/client', typed).href)
    const known = parsed<{ 'm.homeserver'?: { base_url?: string } }>(answer)
    const home = known['m.homeserver']?.base_url
    return home && /^https?:/i.test(home) && URL.canParse(home) ? home : url
  } catch {
    return url
  }
}

/** The bridge starts a program for each request, waits up to 120 seconds for it, and sends even when nobody waits any more. */
const patience = 130_000

/** Phones show numbers with spaces, brackets and dashes, but Signal wants only the digits. */
const digitsOf = (number = '') =>
  /^\W*\+[\d\W]+$/.test(number) ? number.replace(/[^\d+]/g, '') : number

/** Discord refuses the whole message when a link leads to a name without a dot, such as http://nas. */
const linkable = (url?: string | null) =>
  url && new URL(url).hostname.includes('.') ? url : undefined

/**
 * Zulip repeats a refusal for a day when the same id comes again, also after someone has put things right. What was
 * refused is not there, so it may go once more without the id.
 */
const withId = (delivery: string, send: (id?: string) => Promise<unknown>) =>
  send(uuidOf(delivery)).catch((error: Error) => {
    if (!error.message.includes('error 400')) throw error
    return send()
  })

/** What Nextcloud wants with every request. */
const talk = ({ user, password }: Values) => ({
  ...basic(user, password),
  'OCS-APIRequest': 'true',
  Accept: 'application/json',
})

/** Cards of Teams read stars as Markdown, and phones may show a backslash before them. This sign looks the same. */
const withoutStars = (text: string) => text.replaceAll('*', '∗')

export const chats = inGroup({ group: 'chat', suggests: { alerts: true, summaries: true } }, [
  {
    id: 'telegram',
    name: 'Telegram',
    help: 'Write /newbot to @BotFather in Telegram and copy the token it answers with. Then send your new bot any message, so Flugpost finds the chat.',
    link: 'https://t.me/BotFather',
    fields: [
      { ...key, label: 'Token of the bot' },
      { id: 'chat', label: 'Chat ID', optional: true, placeholder: 'Found on its own' },
    ],
    async prepare(context, values) {
      if (values.chat) return values
      type Update = Record<string, { chat?: { id: number } } | undefined>
      const { result } = await answerOf<{ result?: Update[] }>(
        context,
        `https://api.telegram.org/bot${values.key}/getUpdates`,
        { method: 'POST' },
      )
      const chat = result
        ?.flatMap((update) => Object.values(update).map((entry) => entry?.chat?.id))
        .findLast(Boolean)
      if (!chat) throw new UserError('Send your bot a message in Telegram first, then try again.')
      return { ...values, chat: String(chat) }
    },
    async send(context, { key, chat }, item) {
      const url = `https://api.telegram.org/bot${key}/sendMessage`
      const sendTo = (chat_id?: string) =>
        ask(context, url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id,
            parse_mode: 'HTML',
            text: asTelegram(messageOf(item, 3300)),
            link_preview_options: { is_disabled: item.kind === 'summary' },
          }),
        })
      let response = await sendTo(chat)
      // A group that grew gets a new id, and the refusal names it.
      const moved = /"migrate_to_chat_id":\s*(-\d+)/.exec(response.text)?.[1]
      if (!response.ok && moved) response = await sendTo(moved)
      if (!response.ok) throw refusal(url, response)
    },
  },
  {
    id: 'discord',
    name: 'Discord',
    help: 'Open the settings of a channel, then Integrations, Webhooks. Create one and copy its address.',
    fields: [{ ...webhook, placeholder: 'https://discord.com/api/webhooks/…' }],
    async send(context, { url = '' }, item) {
      const address = new URL(url)
      // Without this, Discord does not say when it did not keep a message.
      address.searchParams.set('wait', 'true')
      const link = linkable(item.url)
      const post = (more = {}) =>
        request(context, address.href, {
          json: {
            username: 'Flugpost',
            // Nobody is called by a name that happens to be in an article.
            allowed_mentions: { parse: [] },
            embeds: [
              {
                title: cut(item.title, 250),
                url: link,
                // Every sign can get a backslash, and 4096 characters is the limit.
                description:
                  item.kind === 'summary'
                    ? chatBodyOf(item, 4000)
                    : paragraphs(withoutSigns(bodyOf(item, 1900)), !link && ifShort(item.url, 200)),
                image: linkable(item.image) ? { url: item.image } : undefined,
              },
            ],
            ...more,
          },
        })
      await post().catch((error) => {
        // A forum has no loose messages, only posts with a name.
        if (!(error instanceof UserError) || !error.message.includes('thread_name')) throw error
        return post({ thread_name: cut(item.title, 100) })
      })
    },
  },
  {
    id: 'slack',
    name: 'Slack',
    help: 'Create an app on this page, switch on Incoming Webhooks and add one to a channel.',
    link: 'https://api.slack.com/apps',
    fields: [{ ...webhook, placeholder: 'https://hooks.slack.com/services/…' }],
    async send(context, { url = '' }, item) {
      await request(context, url, {
        json: {
          text: asSlack(messageOf(item, 3000)),
          unfurl_links: false,
          // Videos and pictures have a switch of their own. A summary would show one for every source.
          unfurl_media: item.kind !== 'summary',
        },
      })
    },
  },
  {
    id: 'teams',
    name: 'Microsoft Teams',
    help: 'Open the menu of a channel, choose Workflows and the template "Send webhook alerts to a channel". The ones for specific people or an org do not work here. Copy the address it shows.',
    fields: [{ ...webhook, placeholder: 'https://…' }],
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
                    text: withoutStars(item.title),
                    weight: 'Bolder',
                    size: 'Medium',
                    wrap: true,
                  },
                  {
                    type: 'TextBlock',
                    // Cards only begin a new line after an empty one.
                    text:
                      (item.kind === 'summary'
                        ? withoutHeadings(chatBodyOf(item, 5000))
                        : withoutStars(bodyOf(item, 5000)).replace(/\n+/g, '\n\n')) || ' ',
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
    help: 'Create an incoming webhook under Integrations and copy its address. In Rocket.Chat, enter rocket.cat under Post as.',
    fields: [{ ...webhook, placeholder: 'https://chat.example.org/hooks/…' }],
    async send(context, { url = '' }, item) {
      await request(context, url, {
        json: {
          username: 'Flugpost',
          text: `**${linked(item)}**\n${withoutCalls(chatBodyOf(item, 4000))}`,
        },
      }).catch((error: Error) => {
        // For a webhook that is gone, Mattermost only repeats its secret id, and Rocket.Chat says it had an error.
        const id = url.split('/').pop() || url
        const isRefused =
          error.message.includes(` ${id}`) ||
          / error 50[03]: (Internal Server Error|Service Unavailable)/.test(error.message)
        if (!isRefused) throw error
        throw new UserError(
          `${new URL(url).host} did not accept this webhook. Check that it and its channel still exist, and that webhooks are switched on.`,
        )
      })
    },
  },
  {
    id: 'google-chat',
    name: 'Google Chat',
    help: 'Only works with Google Workspace for a business, not with a private Gmail account. Open a space in a browser, then Apps & integrations, Add webhooks. Create one and copy its link under More.',
    fields: [{ ...webhook, placeholder: 'https://chat.googleapis.com/v1/spaces/…' }],
    async send(context, { url = '' }, item) {
      await withId(item.delivery, (id) => {
        const address = new URL(at(url, ''))
        if (id) address.searchParams.set('requestId', id)
        return request(context, address.href, {
          json: { text: asGoogleChat(messageOf(item, 3500)) },
        })
      })
    },
  },
  {
    id: 'nextcloud-talk',
    name: 'Nextcloud Talk',
    help: 'Copy the link of a conversation, and create an app password in Nextcloud under Settings, Security. Messages come from this account, so one of its own for Flugpost is best. Add it to the conversation first.',
    fields: [
      {
        id: 'room',
        label: 'Link of the conversation',
        placeholder: 'https://cloud.example.org/call/…',
      },
      { id: 'user', label: 'User name' },
      { id: 'password', label: 'App password', secret: true },
    ],
    async prepare(_, values) {
      const [, server, room] =
        /^(https?:\/\/.+?)(?:\/index\.php)?\/call\/(\w+)/.exec(values.room ?? '') ?? []
      if (!room) throw new UserError('This is not the link of a conversation in Nextcloud Talk.')
      return { ...values, url: `${server}/ocs/v2.php/apps/spreed/api/v1/chat/${room}` }
    },
    async send(context, { url = '', ...values }, item) {
      await request(context, url, {
        headers: talk(values),
        json: {
          // Talk takes < for the start of HTML, so an address between < and > is no link there.
          message: `**${linked(item)}**\n\n${markdownOf(item, 8000)}`,
          referenceId: item.delivery,
        },
      })
    },
    // Talk keeps the id, but takes the same one twice.
    async find(context, { url, ...values }, item) {
      const last = `${url}?lookIntoFuture=0&limit=100&setReadMarker=0&markNotificationsAsRead=0&noStatusUpdate=1`
      const { ocs } = await answerOf<{ ocs: { data: { referenceId?: string }[] } }>(context, last, {
        headers: talk(values),
      })
      return ocs.data.find(({ referenceId }) => referenceId === item.delivery)
    },
  },
  {
    id: 'lark',
    name: 'Lark or Feishu',
    help: 'Open the settings of a group, add a custom bot under Bots and copy its webhook address. Leave keywords and signature off in its security settings.',
    fields: [{ ...webhook, placeholder: 'https://open.larksuite.com/open-apis/bot/v2/hook/…' }],
    async send(context, { url = '' }, item) {
      // Errors arrive as a success with a number.
      const { code, msg } = await answerOf<{ code?: number; msg?: string }>(context, url, {
        json: {
          msg_type: 'interactive',
          card: {
            schema: '2.0',
            header: { title: { tag: 'plain_text', content: cut(item.title, 200) } },
            body: {
              elements: [
                {
                  tag: 'markdown',
                  content: paragraphs(
                    markdownOf(item, 4000),
                    item.url && `[${withoutSigns(item.outlet ?? 'Read')}](${item.url})`,
                  ),
                },
              ],
            },
          },
        },
      })
      if (code === 19021 || code === 19024)
        throw new UserError(
          'Switch off keywords and signature in the security settings of the bot in Lark.',
        )
      if (code) throw new UserError(`Lark did not take the message: ${msg}`)
    },
  },
  {
    id: 'matrix',
    name: 'Matrix (Element)',
    help: 'Use an account for your bot and invite it into the room first. Choose a room without encryption, because Flugpost sends its messages unencrypted. For a room without a name, paste its link from Element. The password is only used once, to sign in, and is not kept. An access token from Element runs out after minutes on matrix.org and other servers with the new sign-in.',
    fields: [
      { id: 'url', label: 'Home server', value: 'https://matrix.org' },
      { id: 'user', label: 'User name', optional: true, placeholder: '@news-bot:matrix.org' },
      { id: 'password', label: 'Password', secret: true, optional: true },
      { ...key, label: 'Or an access token', optional: true },
      { id: 'room', label: 'Room', placeholder: '#news:matrix.org' },
    ],
    async prepare(context, values) {
      const { user, password, room = '' } = values
      const url = await homeOf(context, values.url ?? '')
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
      const { room_id: id } = await answerOf<{ room_id: string }>(
        context,
        at(url, `/_matrix/client/v3/join/${encodeURIComponent(roomOf(room))}`),
        { headers: bearer(key), json: {} },
      )
      return { ...values, url, key, password: '', room: id }
    },
    async send(context, { url = '', key, room = '' }, item) {
      const path = `/_matrix/client/v3/rooms/${encodeURIComponent(room)}/send/m.room.message/${item.delivery}`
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
    help: 'Create a bot in Zulip under Personal settings, Bots, of the type Incoming webhook. Copy its email address and its key.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://company.zulipchat.com' },
      { id: 'user', label: 'Email address of the bot' },
      key,
      { id: 'channel', label: 'Channel', placeholder: 'news' },
      { id: 'topic', label: 'Topic', value: 'Flugpost' },
    ],
    async send(context, { url = '', user, key, channel = '', topic = '' }, item) {
      // Zulip shows a backslash as it is. An invisible space keeps a title from calling everyone just as well.
      const content = `**${linked(item)}**\n${chatBodyOf(item, 9000)}`.replace(
        /\\([\\`*_[\]~])/g,
        '\u200b$1',
      )
      await withId(item.delivery, (id) =>
        request(context, at(url, '/api/v1/messages'), {
          // Servers before Zulip 14 ignore the id.
          headers: { ...basic(user, key), ...(id ? { 'Idempotency-Key': id } : {}) },
          form: { type: 'stream', to: channel.replace(/^#/, ''), topic, content },
        }),
      )
    },
  },
  {
    id: 'webex',
    name: 'Webex',
    help: 'Create a bot on this page, copy its access token and add the bot to the space.',
    link: 'https://developer.webex.com/my-apps/new/bot',
    fields: [
      { ...key, label: 'Access token of the bot' },
      { id: 'room', label: 'Name of the space' },
    ],
    async prepare(context, values) {
      const { items } = await answerOf<{ items: { id: string; title: string }[] }>(
        context,
        'https://webexapis.com/v1/rooms?max=500',
        { headers: bearer(values.key) },
      )
      const room = pick(items, values.room, ({ title }) => title)
      if (!room) throw new UserError('The bot is in no space with this name.')
      return { ...values, roomId: room.id }
    },
    async send(context, { key, roomId }, item) {
      const text = `**${linked(item)}**\n\n${bodyOf(item, 6000)}`
      await request(context, 'https://webexapis.com/v1/messages', {
        headers: bearer(key),
        json: {
          roomId,
          // Webex takes 7439 bytes, and hides what looks like a tag. Only a summary is Markdown already.
          markdown: cutBytes(item.kind === 'summary' ? text : text.replace(/</g, '&lt;'), 7400),
        },
      })
    },
  },
  {
    id: 'signal',
    name: 'Signal',
    help: 'Needs signal-cli-rest-api on a computer of yours, linked to a number.',
    link: 'https://github.com/bbernhard/signal-cli-rest-api',
    fields: [
      { id: 'url', label: 'Address', value: 'http://127.0.0.1:8080' },
      { id: 'from', label: 'Number it sends from', placeholder: '+49…' },
      { id: 'to', label: 'Number or group that receives', placeholder: '+49…' },
    ],
    async prepare(context, values) {
      const from = digitsOf(values.from)
      const to = digitsOf(values.to)
      // Numbers, ids, user names and their links are used as they are. Anything else is the name of a group.
      if (
        /^(\+\d+|group\.\S+|[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}|\S+\.\d{2,}|https:\S+)$/i.test(
          to,
        )
      )
        return { ...values, from, to }
      const groups = await answerOf<{ id: string; name: string; member: boolean }[]>(
        context,
        at(values.url ?? '', `/v1/groups/${encodeURIComponent(from)}`),
        { timeout: patience },
      )
      const group = pick(
        groups.filter(({ member }) => member),
        to,
        ({ name }) => name,
      )
      if (!group)
        throw new UserError(
          'Signal knows no group with this name. Enter the name of a group, or a number with its country code, such as +49.',
        )
      return { ...values, from, groupId: group.id }
    },
    async send(context, { url = '', from = '', to = '', groupId }, item) {
      await request(context, at(url, '/v2/send'), {
        json: {
          number: from,
          recipients: [groupId ?? to],
          message: `${item.title}\n${plain(item)}`,
        },
        timeout: patience,
      })
    },
  },
])
