import { complete } from '../address.ts'
import { UserError } from '../context.ts'
import { bearer, detailOf, request } from './request.ts'
import { asMarkdown, linkOf } from './texts.ts'
import { inGroup, key, type Listed, type OutgoingItem, type Values, webhook } from './types.ts'

/** What arrives at a webhook. `schemas/webhook.schema.json` tells others about each field. */
export const payloadOf = ({ file, markdown, publishedAt, ...item }: OutgoingItem) => ({
  ...item,
  markdown: file?.content ?? markdown,
  publishedAt: publishedAt ? new Date(publishedAt).toISOString() : undefined,
  path: file?.path,
})

/** Sends everything as JSON with its Markdown. What happens then is up to the program at that address. */
const hook = ({
  keyLabel = 'Bearer token',
  authorize = bearer,
  ...about
}: {
  id: string
  name: string
  help: string
  link?: string
  placeholder?: string
  /** Some services want their key in a header of their own. */
  keyLabel?: string
  authorize?: (key: string) => Record<string, string>
}): Listed => ({
  ...about,
  fields: [
    { ...webhook, label: 'Address', placeholder: about.placeholder ?? 'https://' },
    { id: 'secret', label: keyLabel, secret: true, optional: true },
  ],
  updates: true,
  async send(context, { url = '', secret }, item) {
    // Some services insist on the slash at the end.
    await request(context, complete(url), {
      headers: secret ? authorize(secret.replace(/^bearer\s+/i, '')) : {},
      json: payloadOf(item),
    })
  },
})

const suggests = { bookmarks: true, summaries: true, alerts: true }

export const automation = inGroup({ group: 'more', suggests }, [
  hook({
    id: 'n8n',
    name: 'n8n',
    help: 'Start a workflow with a Webhook node, set its method to POST, publish or activate the workflow and copy the production URL. The test URL takes only one message. To use a token, choose Header Auth in the node with the name Authorization and the value Bearer, a space and your token.',
    placeholder: 'https://n8n.example.org/webhook/…',
  }),
  hook({
    id: 'zapier',
    name: 'Zapier',
    help: 'Start a Zap with Webhooks by Zapier and the event Catch Hook, and copy its address. Webhooks need a paid plan of Zapier. Zapier reaches thousands of apps, such as Google Sheets, OneNote and Evernote.',
    link: 'https://zapier.com/apps/webhook/integrations',
    placeholder: 'https://hooks.zapier.com/hooks/catch/…',
  }),
  hook({
    id: 'make',
    name: 'Make',
    help: 'Start a scenario with the module Webhooks, Custom webhook, and copy its address. Then save and activate the scenario. Until then, everything only waits in Make.',
    placeholder: 'https://hook.eu2.make.com/…',
    keyLabel: 'API key',
    authorize: (key) => ({ 'x-make-apikey': key }),
  }),
  {
    ...hook({
      id: 'power-automate',
      name: 'Power Automate',
      help: 'Start a flow with the trigger When an HTTP request is received, let anyone trigger it, and copy its address after saving. It reaches Outlook, OneNote, Microsoft To Do, Excel and SharePoint.',
      link: 'https://make.powerautomate.com',
    }),
    // The address carries its own key, and a second one beside it is an error there.
    fields: [{ ...webhook, label: 'Address', placeholder: 'https://…/workflows/…' }],
  },
  hook({
    id: 'webhook',
    name: 'Webhook',
    help: 'Sends everything as JSON with its Markdown to any address, for example to Node-RED, Huginn, Activepieces or a script. In Node-RED, end the flow with an HTTP Response node. In Activepieces, publish the flow first.',
  }),
  {
    id: 'api',
    name: 'Any other service',
    help: 'For everything with an API that is not in this list. Write the request the way the service wants it, as JSON or as a form such as title={title}&link={url}. These words are replaced in the address and the content: {title}, {url}, {text}, {markdown}, {note}, {outlet}, {tags} and {date}. {delivery} stays the same when something is sent again because an answer got lost, and it can also stand in a header.',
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
          JSON.parse(fill(values.body ?? '', {}, () => 'a'))
        } catch {
          throw new UserError('The content is not valid JSON. Put every {word} in quotation marks.')
        }
      }
      return { ...values, method }
    },
    async send(context, { url = '', method, header = '', body = '' }, item) {
      const words = {
        title: item.title,
        url: linkOf(item, context) || '',
        text: item.text,
        markdown: asMarkdown(item),
        note: item.note ?? '',
        outlet: item.outlet ?? '',
        tags: item.tags.join(', '),
        date: new Date(item.publishedAt ?? context.now()).toISOString(),
        delivery: item.delivery,
      }
      const [type, content] = contentOf(body, method === 'GET' ? {} : words, item.tags)
      const headers = linesOf(header).map((line) => {
        const colon = line.indexOf(':')
        const value = line.slice(colon + 1).trim()
        return [line.slice(0, colon), value.replaceAll('{delivery}', item.delivery)]
      })
      const address = complete(fill(url.trim(), words, encodeURIComponent))
      const { text } = await request(context, address, {
        method: method as Method,
        headers: {
          ...(body && !/^content-type:/im.test(header) ? { 'Content-Type': type } : {}),
          ...Object.fromEntries(headers),
        },
        body: method === 'GET' ? undefined : content,
      })
      if (isRefused(text))
        throw new UserError(`${new URL(address).host} did not accept this${detailOf(text)}`)
    },
  },
  {
    id: 'ifttt',
    name: 'IFTTT',
    help: 'Create an applet with "Receive a web request with a JSON payload" and enter the name of its event. This page shows the key under Documentation.',
    link: 'https://ifttt.com/maker_webhooks',
    fields: [{ id: 'event', label: 'Event', value: 'flugpost' }, key],
    suggests: { bookmarks: true },
    async send(context, { event = '', key = '' }, item) {
      const { title, url, text, tags, outlet, delivery } = item
      // IFTTT also shows addresses that end with the key.
      const ownKey = key.split('/').findLast(Boolean)
      await request(
        context,
        `https://maker.ifttt.com/trigger/${encodeURIComponent(event)}/json/with/key/${ownKey}`,
        { json: { title, url, text, tags, outlet, delivery } },
      )
    },
  },
])

const methods = ['POST', 'PUT', 'PATCH', 'GET'] as const
type Method = (typeof methods)[number]

/** A Markdown link such as [{title}]({url}) also begins with a bracket. In JSON a quotation mark comes before the first ](. */
const isJson = (body = '') => /^\s*[[{]\s*["{[\]}]/.test(body) && !/^\s*\[[^\]"]*\]\(/.test(body)

/** In a list without other words, {tags} becomes one entry for each tag. Beside others, as in a row, each has its own place. */
function withTags(json: string, all: string[]): string {
  const tags = all.map((tag) => JSON.stringify(tag)).join(', ')
  return json.replace(/\[[^[\]{}]*"\{tags\}"[^[\]{}]*\]/g, (list) =>
    list.replace(/([[,])\s*"\{tags\}"\s*(,|(?=\]))/g, (_, before: string, after: string) =>
      tags ? `${before}${tags}${after}` : before === '[' ? before : after,
    ),
  )
}

/** Slack and most services with GraphQL answer 200 even when they refuse, and only the text says so. */
const isRefused = (text: string) => {
  try {
    const { ok, errors } = JSON.parse(text) ?? {}
    return ok === false || (Array.isArray(errors) && errors.length > 0)
  } catch {
    return false
  }
}

const isForm = (body = '') =>
  body
    .trim()
    .split('&')
    .every((part) => /^[\w.[\]-]+=.*$/.test(part))
const linesOf = (text = '') => text.split('\n').filter((line) => line.trim())

/** Replaces words such as {title}. Everything else in braces stays, because JSON has them too. */
const fill = (text: string, words: Values, quoted: (word: string) => string) =>
  text.replace(/\{(title|url|text|markdown|note|outlet|tags|date|delivery)\}/g, (_, name) =>
    quoted(words[name] ?? ''),
  )

/** The type of a body, and the body with every word filled in the way this type needs it. */
function contentOf(body: string, words: Values, tags: string[]): [type: string, content: string] {
  if (isJson(body)) {
    // A quotation mark or a line break in a title would end the text.
    const quoted = (word: string) => JSON.stringify(word).slice(1, -1)
    return ['application/json', fill(withTags(body, tags), words, quoted)]
  }
  if (isForm(body)) {
    const form = body.trim().replace(/ /g, '+')
    return ['application/x-www-form-urlencoded', fill(form, words, encodeURIComponent)]
  }
  return ['text/plain; charset=utf-8', fill(body, words, String)]
}
