import { complete } from '../address.ts'
import { type Context, UserError } from '../context.ts'
import { mailOf } from './mail.ts'
import { answerOf, at, bearer, request } from './request.ts'
import { bodyOf, cut, cutBytes, ifShort, linkOf, plain, shortOf } from './texts.ts'
import type { Connector } from './types.ts'

const suggests = { alerts: true, summaries: true }
const key = { id: 'key', label: 'Key', secret: true }
const webhook = { id: 'url', label: 'Webhook address', secret: true }

/** The actions of Home Assistant that send a notification. Each phone has its own. */
async function notifiersOf(context: Context, url: string, key?: string): Promise<string[]> {
  type Domain = { domain: string; services: object }
  const headers = bearer(key)
  const all = await answerOf<Domain[]>(context, at(url, '/api/services'), { headers })
  return all.flatMap(({ domain, services }) => (domain === 'notify' ? Object.keys(services) : []))
}
const isPhone = (name: string) => name.startsWith('mobile_app_')

export const push: Connector[] = [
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
      const [topic, ...more] = pathname.split('/').filter(Boolean)
      if (!topic || more.length > 0)
        throw new UserError('Enter the address with the topic, such as ntfy.sh/news-7f3.')
      await request(context, origin, {
        headers: key ? bearer(key) : {},
        json: {
          topic,
          title: cutBytes(item.title, 1000),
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
      const { text } = await request(context, 'https://api.pushover.net/1/messages.json', {
        json: {
          token: key,
          user,
          title: cut(item.title, 240),
          message: shortOf(item, 900),
          url: ifShort(linkOf(item, context), 512),
          url_title: item.url ? 'Read the article' : undefined,
        },
      })
      // Pushover accepts a message that no device can receive, and only mentions it in the answer.
      if (/no active devices/i.test(text))
        throw new UserError(
          'Pushover has no active device for this user key. Open the Pushover app on your phone and sign in.',
        )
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
    help: 'A free app for iPhones. Open the server list in the app, tap your server and choose Copy Address and Key.',
    link: 'https://apps.apple.com/app/id1403753865',
    fields: [{ ...webhook, label: 'Address from the app', placeholder: 'https://api.day.app/…' }],
    suggests,
    async prepare(_, values) {
      // An own server can be in a folder, and the app copies two slashes when its address was typed with one.
      const [, server, device] =
        /^(https?:\/\/[^/]+(?:\/+[\w.-]{1,7})*)\/+([\w-]{8,})/.exec(values.url ?? '') ?? []
      if (!device) throw new UserError('Copy the whole address, with the key at its end.')
      return { ...values, server: `${server}/push`, device }
    },
    async send(context, { server = '', device }, item) {
      await request(context, server, {
        json: {
          device_key: device,
          title: item.title,
          body: shortOf(item, 1000),
          url: linkOf(item, context),
          group: 'Flugpost',
          level: item.kind === 'alert' ? 'timeSensitive' : 'active',
        },
      }).catch((error: Error) => {
        if (/ error 418/.test(error.message))
          throw new UserError(
            'This server wants a name and password. Write them into the address, such as https://name:password@bark.example.org/key.',
          )
        // Bark speaks of a device token, which nobody has ever seen.
        const isGone = /token (?:invalid|from database)|no rows in|BadDeviceToken|Unregistered/i
        if (isGone.test(error.message))
          throw new UserError(
            'Bark does not know this key any more. Copy the address from the app again and enter it here.',
          )
        throw error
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
    help: 'Sends a notification to your phones. Create a long-lived access token in your profile, under Security. The action notify reaches every phone, and one such as notify.mobile_app_pixel_8 only that phone.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'http://homeassistant.local:8123' },
      { ...key, label: 'Access token' },
      { id: 'service', label: 'Action', value: 'notify' },
    ],
    suggests: { alerts: true },
    async prepare(context, values) {
      // Pages of Home Assistant have paths, but it always lives at the root of its address.
      const { origin } = new URL(complete(values.url ?? ''))
      const service = (values.service ?? '').toLowerCase().replace(/^notify\./, '')
      const names = await notifiersOf(context, origin, values.key)
      // Without a phone, notify.notify answers as if everything went well and reaches nobody.
      if (service === 'notify' && !names.some(isPhone))
        throw new UserError(
          'Home Assistant has no phone to notify. Sign in to its app on your phone and allow notifications there, then try again.',
        )
      if (!names.includes(service))
        throw new UserError(
          `Home Assistant has no action notify.${service}. Enter one of these: ${names.filter((name) => name !== 'send_message').join(', ')}.`,
        )
      return { ...values, url: origin, service }
    },
    async send(context, { url = '', key, service = 'notify' }, item) {
      const name = service.replace(/^notify\./, '')
      await request(context, at(url, `/api/services/notify/${encodeURIComponent(name)}`), {
        headers: bearer(key),
        json: {
          title: item.title,
          message: shortOf(item, 1000),
          data: { url: linkOf(item, context), clickAction: linkOf(item, context) },
        },
      }).catch(async (error: Error) => {
        // One phone of several is away. The others have the message, and another try would ring them again.
        const away = /Device\(s\) with webhook id\(s\) (.+) not connected/.exec(error.message)?.[1]
        if (name !== 'notify' || !away) throw error
        const phones = (await notifiersOf(context, url, key)).filter(isPhone)
        if (phones.length <= away.split(',').length) throw error
      })
    },
  },
  {
    id: 'apprise',
    name: 'Apprise',
    group: 'push',
    help: 'Reaches over 100 more services through an Apprise server of yours. Enter its address with /notify/ and the name of a saved configuration. If the server wants a name and password, write them into the address, such as http://name:password@apprise.local:8000/notify/flugpost.',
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
    async prepare(_, values) {
      // The page of a configuration only gives it out again, which looks like a success.
      const url = at(values.url ?? '', '').replace(/\/(?:cfg|get)\/(?=[\w-]+$)/, '/notify/')
      if (!/\/notify(\/|$)/.test(url))
        throw new UserError('Enter the address with /notify/ and the name of your configuration.')
      return { ...values, url }
    },
    async send(context, { url = '', tag }, item) {
      await request(context, at(url, ''), {
        json: {
          title: item.title,
          body: [bodyOf(item, 4000), item.url].filter(Boolean).join('\n\n') || item.title,
          type: item.kind === 'alert' ? 'warning' : 'info',
          // Only a summary is Markdown. Apprise escapes plain text itself where a service needs it.
          format: item.kind === 'summary' ? 'markdown' : 'text',
          ...(tag ? { tag } : {}),
        },
      })
    },
  },
]
