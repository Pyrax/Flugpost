import { UserError } from '../context.ts'
import { mailOf } from './mail.ts'
import { at, bearer, request } from './request.ts'
import { bodyOf, cut, ifShort, linkOf, plain, shortOf } from './texts.ts'
import type { Connector } from './types.ts'

const suggests = { alerts: true, summaries: true }
const key = { id: 'key', label: 'Key', secret: true }
const webhook = { id: 'url', label: 'Webhook address', secret: true }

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
