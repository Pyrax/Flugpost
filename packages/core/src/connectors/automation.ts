import { complete } from '../address.ts'
import { UserError } from '../context.ts'
import { bearer, request } from './request.ts'
import { asMarkdown } from './texts.ts'
import type { Connector } from './types.ts'

const key = { id: 'key', label: 'Key', secret: true }
const webhook = { id: 'url', label: 'Webhook address', secret: true }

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

export const automation: Connector[] = [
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
