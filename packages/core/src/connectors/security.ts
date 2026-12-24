import { UserError } from '../context.ts'
import { at, basic, bearer, parsed, request } from './request.ts'
import { cut, issueText, withNote } from './texts.ts'
import type { Connector, Item } from './types.ts'

const key = { id: 'key', label: 'Key', secret: true }

/** For teams that watch over the security of others. */
export const security: Connector[] = [
  {
    id: 'pagerduty',
    name: 'PagerDuty',
    group: 'security',
    help: 'Open a service, then Integrations, and add Events API V2. Copy its integration key. Every alert opens an incident.',
    fields: [
      { ...key, label: 'Integration key' },
      {
        id: 'severity',
        label: 'Severity',
        value: 'warning',
        placeholder: 'critical, error, warning or info',
      },
    ],
    suggests: { alerts: true },
    takes: ['alerts'],
    async prepare(_, values) {
      const severity = values.severity?.toLowerCase() ?? ''
      if (!['critical', 'error', 'warning', 'info'].includes(severity))
        throw new UserError('The severity is one of critical, error, warning or info.')
      return { ...values, severity }
    },
    async check(context, { key }) {
      // A test opens an incident that wakes someone, so it is closed in the next moment.
      const test = { routing_key: key, dedup_key: `flugpost-test-${context.now()}` }
      const send = (json: object) =>
        request(context, 'https://events.pagerduty.com/v2/enqueue', { json: { ...test, ...json } })
      const payload = { summary: 'Flugpost is connected', source: 'Flugpost', severity: 'info' }
      await send({ event_action: 'trigger', payload })
      await send({ event_action: 'resolve' })
    },
    async send(context, { key, severity }, item) {
      await request(context, 'https://events.pagerduty.com/v2/enqueue', {
        json: {
          routing_key: key,
          event_action: 'trigger',
          dedup_key: item.id,
          payload: {
            summary: cut(item.title, 1000),
            source: item.outlet || 'Flugpost',
            severity,
            custom_details: { text: cut(item.text, 4000), note: item.note },
          },
          links: item.url ? [{ href: item.url, text: item.outlet || 'Article' }] : [],
        },
      })
    },
  },
  {
    id: 'misp',
    name: 'MISP',
    group: 'security',
    help: 'Create a key in MISP under My Profile, Auth keys. Every item becomes an event with its link and its CVE numbers, visible to your organisation only. A certificate that MISP made for itself is not accepted, only one from a public authority.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://misp.example.org' },
      { ...key, label: 'Authentication key' },
    ],
    suggests: {},
    async send(context, { url = '', key = '' }, item) {
      const add = (type: string, value: string) => ({
        type,
        value,
        category: 'External analysis',
        to_ids: false,
      })
      await request(context, at(url, '/events/add'), {
        headers: { Authorization: key, Accept: 'application/json' },
        json: {
          info: item.title,
          distribution: '0',
          threat_level_id: '4',
          analysis: '0',
          date: new Date(item.publishedAt || context.now()).toISOString().slice(0, 10),
          Attribute: [
            ...(item.url ? [add('link', item.url)] : []),
            ...(withNote(item) ? [add('text', withNote(item))] : []),
            ...vulnerabilitiesIn(item).map((id) => add('vulnerability', id)),
          ],
        },
      })
    },
  },
  {
    id: 'splunk',
    name: 'Splunk',
    group: 'security',
    help: 'Create a token in Splunk under Settings, Data inputs, HTTP Event Collector. The address often ends with port 8088. A certificate that Splunk made for itself is not accepted, only one from a public authority.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://splunk.example.org:8088' },
      { ...key, label: 'Token' },
    ],
    suggests: { alerts: true },
    async send(context, { url = '', key }, item) {
      // People also copy the whole address, with the path at its end.
      const address = url.replace(/\/services\/collector.*$/, '')
      await request(context, at(address, '/services/collector/event'), {
        headers: { Authorization: `Splunk ${key}` },
        json: {
          time: context.now() / 1000,
          source: 'flugpost',
          sourcetype: 'flugpost:item',
          event: eventOf(item),
        },
      })
    },
  },
  {
    id: 'elasticsearch',
    name: 'Elasticsearch or OpenSearch',
    group: 'security',
    help: 'Every item becomes a document in the index. Enter a user name and password, or only an API key. A certificate that Elasticsearch made for itself is not accepted, only one from a public authority.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://elastic.example.org:9200' },
      { id: 'index', label: 'Index', value: 'flugpost' },
      { id: 'user', label: 'User name', optional: true },
      { ...key, label: 'Password or API key' },
    ],
    suggests: { alerts: true },
    updates: true,
    async send(context, { url = '', index = '', user, key = '' }, item) {
      const path = [index, '_doc', item.id].map(encodeURIComponent).join('/')
      await request(context, at(url, `/${path}`), {
        method: 'PUT',
        headers: user ? basic(user, key) : { Authorization: `ApiKey ${key}` },
        json: { '@timestamp': new Date(context.now()).toISOString(), ...eventOf(item) },
      })
    },
  },
  {
    id: 'thehive',
    name: 'TheHive',
    group: 'security',
    help: 'Create an API key for your user in TheHive. Every item becomes an alert that can turn into a case.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://thehive.example.org' },
      { ...key, label: 'API key' },
    ],
    suggests: { alerts: true },
    async send(context, { url = '', key }, item) {
      const alerts = at(url, '/api/v1/alert')
      const headers = bearer(key)
      const description = issueText(item)
      await request(context, alerts, {
        headers,
        json: {
          type: 'news',
          source: 'Flugpost',
          sourceRef: item.id,
          title: cut(item.title, 500),
          description,
          severity: 2,
          tags: [...item.tags, ...vulnerabilitiesIn(item)],
          externalLink: item.url ?? undefined,
        },
      }).catch(async (error: unknown) => {
        // TheHive takes each alert once. After a lost answer, or from someone else, it is there already.
        const is = (_field: string, _value: string) => ({ _eq: { _field, _value } })
        const filter = {
          _name: 'filter',
          _and: [is('source', 'Flugpost'), is('sourceRef', item.id)],
        }
        const [alert] = await request(context, at(url, '/api/v1/query'), {
          headers,
          json: { query: [{ _name: 'listAlert' }, filter] },
        })
          .then((response) => parsed<{ _id: string }[]>(response))
          .catch(() => [])
        if (!alert) throw error
        await request(context, `${alerts}/${alert._id}`, {
          method: 'PATCH',
          headers,
          json: { description },
        })
      })
    },
  },
]

const vulnerabilitiesIn = ({ title, text, markdown }: Item) => [
  ...new Set(
    `${title} ${text} ${markdown}`.match(/CVE-\d{4}-\d{4,7}/gi)?.map((id) => id.toUpperCase()),
  ),
]

/** For programs that search and count events. */
const eventOf = (item: Item) => ({
  id: item.id,
  kind: item.kind,
  title: item.title,
  url: item.url,
  text: withNote(item),
  outlet: item.outlet,
  tags: item.tags,
  vulnerabilities: vulnerabilitiesIn(item),
  published: item.publishedAt ? new Date(item.publishedAt).toISOString() : undefined,
})
