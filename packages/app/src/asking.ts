import type { Pending } from '@flugpost/core'
import { type Fields, fieldsOf, isRecord } from '@flugpost/core/fields'
import { useState } from 'react'
import { clockAt, longTime, number, plural, t } from './language.ts'
import { choices } from './settings.ts'

/** What the assistant wants to change, in the words of the app, so that a person knows what they agree to. */

type Asked = Pick<Pending, 'name' | 'input' | 'names' | 'before' | 'isNewFolder' | 'summary'>
type Line = [name: string, value: string]

const isSame = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other)
const isEmpty = (value: unknown) =>
  value === null || value === '' || (Array.isArray(value) && value.length === 0)

const nameIn = (names: Asked['names'], id: unknown) =>
  names && Object.hasOwn(names, `${id}`) ? names[`${id}`] : `${id}`

const inFolder = (folder: unknown, isNew = false) =>
  t(isNew ? 'the new folder “{folder}”' : 'the folder “{folder}”', { folder: String(folder) })

const marking = ({ read, bookmarked }: Fields) =>
  [
    read !== undefined && t(read ? 'Mark as read' : 'Mark as unread'),
    bookmarked !== undefined && t(bookmarked ? 'Bookmark' : 'Remove the bookmark'),
  ]
    .filter(Boolean)
    .join(', ')

const newRules: Record<string, string> = {
  alert: 'Add the alert “{name}”',
  mute: 'Hide articles with the filter “{name}”',
  save: 'Bookmark articles with the filter “{name}”',
}
/** The pages know alerts and filters, but no rules. */
const isAlert = ({ before }: Asked) => fieldsOf(before).kind === 'alert'

/**
 * One sentence for each change. `what` names the feeds, articles and so on it is about. Fields that a sentence tells are
 * named behind it, all others follow below it.
 */
const sentences: Record<
  string,
  [say: (fields: Fields, what: string, asked: Asked) => string, ...told: string[]]
> = {
  'articles.mark': [(fields, what) => `${marking(fields)}: ${what}`, 'read', 'bookmarked'],
  'articles.markAllRead': [
    (fields) =>
      t(
        fields.undo
          ? 'Undo “Mark all as read”'
          : Object.values(fields).every(isEmpty)
            ? 'Mark all articles as read'
            : 'Mark all of these as read',
      ),
    'undo',
  ],
  'articles.note': [
    ({ text }, what, { before }) =>
      t(
        !text
          ? 'Remove the note on: {what}'
          : before
            ? 'Replace your note on: {what}'
            : 'Write a note on: {what}',
        { what },
      ),
  ],
  'articles.rewrite': [(_, what) => t('Rewrite with AI: {what}', { what })],
  'articles.showOriginal': [
    ({ original }, what) =>
      t(original ? 'Show the original title of: {what}' : 'Show the title by AI of: {what}', {
        what,
      }),
    'original',
  ],
  'connections.send': [
    ({ id, articleId, summaryId }, _, { names }) =>
      t('Send to {name}: {what}', {
        name: nameIn(names, id) ?? '',
        what: nameIn(names, articleId || summaryId) ?? '',
      }),
  ],
  'discover.find': [
    ({ source }) =>
      t('Look for feeds at {name}', { name: words(`${source}`.replaceAll('-', ' ')) }),
    'source',
  ],
  'feeds.add': [
    ({ title }) => (title ? t('Add {name}', { name: `${title}` }) : t('Add a feed')),
    'title',
  ],
  'feeds.find': [() => t('Look for feeds at this address')],
  'feeds.move': [
    ({ folder }, what, { isNewFolder }) =>
      folder
        ? t('Put into {folder}: {what}', { folder: inFolder(folder, isNewFolder), what })
        : t('Take out of the folder: {what}', { what }),
    'folder',
  ],
  'feeds.remove': [(_, what) => t('Unsubscribe from {what}', { what })],
  'feeds.replace': [(_, what) => t('Change the address of {what}', { what })],
  'feeds.restore': [(_, what) => t('Bring back {what}', { what })],
  'feeds.setAside': [(_, what) => t('Set aside {what}', { what })],
  'feeds.update': [(_, what) => t('Change the feed {what}', { what })],
  'folders.add': [({ name }) => t('Create {folder}', { folder: inFolder(name) }), 'name'],
  'folders.remove': [
    (_, what) => t('Delete {folder}. Its feeds stay.', { folder: inFolder(what) }),
  ],
  'folders.restore': [(_, what) => t('Bring back {folder}', { folder: inFolder(what) })],
  'folders.sort': [(_, what) => t('Put the folders in this order: {what}', { what })],
  'folders.update': [(_, what) => t('Change {folder}', { folder: inFolder(what) })],
  'packages.follow': [() => t('Follow the new versions of these packages')],
  'rules.remove': [
    (_, what, asked) =>
      t(isAlert(asked) ? 'Delete the alert “{name}”' : 'Delete the filter “{name}”', {
        name: what,
      }),
  ],
  'rules.save': [
    ({ id, kind, name }, what, asked) =>
      id
        ? t(isAlert(asked) ? 'Change the alert “{name}”' : 'Change the filter “{name}”', {
            name: what,
          })
        : t(newRules[`${kind}`] ?? 'Add the filter “{name}”', { name: `${name}` }),
    'kind',
    'name',
  ],
  'settings.update': [() => t('Change your settings')],
  'summaries.create': [() => t('Write a summary')],
  'summaries.remove': [(_, what) => t('Delete the summary “{name}”', { name: what })],
}

/** Ids that say what the change is about. Those of a place, such as a folder, are lines of their own. */
const isAbout = (field: string) => /^(?:ids?|articleId|summaryId)$/.test(field)

const manyNames = 5

/** Whom or what a change is about, with the folder that a feed leaves. */
function namesIn({ name, input, names, before }: Asked): string[] {
  const from = name === 'feeds.move' ? fieldsOf(before) : {}
  const { folder } = fieldsOf(input)
  return Object.entries(fieldsOf(input))
    .filter(([field]) => isAbout(field))
    .flatMap(([, value]) => value)
    .map((id) => {
      const known = nameIn(names, id) ?? ''
      const place = from[`${id}`]
      return place && `${place}`.toLowerCase() !== `${folder}`.toLowerCase()
        ? t('{name} (now in “{folder}”)', { name: known, folder: `${place}` })
        : known
    })
}

/** Many names follow below the sentence, except for an order, which is nothing without them. */
const isLongList = ({ name }: Asked, all: string[]) =>
  all.length > manyNames && name !== 'folders.sort'

/** What the assistant wants to do, as one sentence. */
export function askText(asked: Asked): string {
  const names = namesIn(asked)
  const what = !isLongList(asked, names)
    ? names.join(', ')
    : asked.name.startsWith('feeds.')
      ? plural(names.length, '{n} feed', '{n} feeds')
      : plural(names.length, '{n} article', '{n} articles')
  const [say] = sentences[asked.name] ?? []
  if (say) return say(fieldsOf(asked.input), what, asked)
  return [t(asked.summary), what].filter(Boolean).join(': ')
}

/** The same words as on the pages of the app. What is missing here gets the words of its field. */
const fieldNames: Record<string, string> = {
  kind: 'What to do',
  name: 'Name',
  title: 'Name',
  terms: 'Words',
  match: 'Match',
  places: 'Where',
  fields: 'Where to look',
  maxPerDay: 'At most each day',
  question: 'Question for the AI',
  enabled: 'Switched on',
  url: 'Address',
  order: 'Order',
  folderId: 'Folder',
  onHome: 'Show on Home',
  feedId: 'Feed',
  view: 'List',
  query: 'Search',
  olderThan: 'Older than',
  mode: 'Brightness',
  justify: 'Justified text',
  ownLook: 'Use this look only on this device',
  mergeStories: 'Group the same story',
  readOnScroll: 'Mark as read while scrolling',
  openOriginal: 'Open articles on their website',
  wholeArticles: 'Load whole articles by themselves',
  pictures: 'Load pictures in articles',
  previews: 'Look up missing pictures',
  refreshMinutes: 'Check feeds',
  wifiOnly: 'Load news only on Wi-Fi',
  keepDays: 'Keep read articles',
  keepUnreadDays: 'Keep unread articles',
  shareLinks: 'Own links in the menu of an article',
  'list.title': 'Title',
  minutes: 'Reading time',
  date: 'Time',
  image: 'Photo',
  lines: 'Length of the summary',
  'notifications.enabled': 'Tell me about new articles',
  detail: 'What it contains',
  everyMinutes: 'At most',
  channels: 'Where they arrive',
  quiet: 'Hold messages during quiet hours',
  quietFrom: 'Quiet hours from',
  quietTo: 'Quiet hours to',
  alertsAnytime: 'Let alerts through',
  'ai.titles': 'Rewrite titles',
  'ai.summaries': 'Write a short summary for each article',
  'ai.language': 'Translate titles and summaries into',
  'ai.articles': 'Translate whole articles too',
  'ai.instructions': 'Your instructions',
  briefing: 'Briefing on Home',
  monthlyTokens: 'Stop for the month after',
  daily: 'Every day',
  weekly: 'Every week',
  monthly: 'Every month',
  at: 'Ready at',
  topics: 'Topics',
  'digests.notify': 'Tell me when one is ready',
  'digests.home': 'Show the newest one on Home',
  vault: 'Name of your vault',
  'markdown.fullText': 'Save the whole article',
  'markdown.summaries': 'Save summaries too',
  notify: 'Include in notifications',
  fullText: 'Always load whole articles',
  keep: 'Keep it, also when it is hardly read',
  outside: 'Allow AI and connected services',
  'options.pictures': 'Show pictures at once',
}
const groupNames: Record<string, string> = {
  list: 'Lists',
  notifications: 'Notifications',
  ai: 'AI',
  digests: 'Summaries',
  markdown: 'Markdown',
}
/** Only the engine knows these parts. */
const isInner = (field: string) => field === 'spec' || field === 'options'

const words = (name: string) => {
  const text = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function nameOf(path: string[]): string {
  const [field = '', group = ''] = path.filter((part) => !isInner(part)).reverse()
  const label =
    fieldNames[path.join('.')] ??
    fieldNames[`${group}.${field}`] ??
    fieldNames[field] ??
    words(field)
  return group ? `${t(groupNames[group] ?? words(group))}, ${t(label)}` : t(label)
}

/** What can be chosen, as it is called on the screen. */
const valueNames: Record<string, () => [value: unknown, label: string][]> = {
  mode: choices.mode,
  textSize: choices.textSize,
  lines: choices.lines,
  order: choices.order,
  pictures: choices.pictures,
  refreshMinutes: choices.refresh,
  keepDays: choices.keep,
  keepUnreadDays: choices.keep,
  everyMinutes: choices.often,
  detail: choices.detail,
  titles: choices.titles,
  monthlyTokens: choices.tokens,
  kind: () => [
    ['alert', t('Alert you')],
    ['mute', t('Hide the articles')],
    ['save', t('Bookmark the articles')],
  ],
  view: () => [
    ['all', t('All articles')],
    ['unread', t('Unread')],
    ['bookmarks', t('Bookmarks')],
    ['alerts', t('Alerts')],
  ],
  match: () => [
    ['any', t('One of them')],
    ['all', t('All of them')],
  ],
  period: () => [
    ['day', t('The last day')],
    ['week', t('The last week')],
    ['month', t('The last month')],
  ],
  fields: () => [
    ['title', t('Title')],
    ['text', t('Text')],
    ['author', t('Author')],
    ['tags', t('Tags')],
  ],
  channels: () => [
    ['app', t('In Flugpost')],
    ['push', t('In the browser')],
  ],
  style: () => [
    ['points', t('Main points')],
    ['shorten', t('Shorter')],
    ['simplify', t('Simpler words')],
    ['translate', t('In another language')],
  ],
}

const timesOfDay = ['at', 'quietFrom', 'quietTo']

/** What it means when nothing is chosen. */
const emptyNames: Record<string, string> = {
  title: 'the one the publisher chose',
  places: 'In every feed',
  language: 'Never',
}
/** These options of a feed or a folder have no setting for everything. */
const isOwn = (field: string) => ['keep', 'fullText', 'outside', 'pictures'].includes(field)

function inWords(value: unknown, path: string[], names: Asked['names']): string {
  const field = path.at(-1) ?? ''
  const chosen = valueNames[field]?.().find(([known]) => known === value)
  if (chosen) return chosen[1]
  // Every folder is on Home until someone does not want that.
  if (field === 'onHome' && value === null) return t('on')
  if (value === null && path.includes('options')) return t(isOwn(field) ? 'off' : 'as everywhere')
  if (isEmpty(value)) return t(emptyNames[field] ?? 'none')
  if (value === true) return t('on')
  if (value === false) return t('off')
  if (Array.isArray(value)) return value.map((one) => inWords(one, path, names)).join(', ')
  if (isRecord(value)) return Object.values(value).join(' ')
  if (typeof value === 'number') return amount(value, field)
  if (timesOfDay.includes(field)) return clockAt(String(value))
  return field === 'theme' ? words(`${value}`.replace('-', ' ')) : (nameIn(names, value) ?? '')
}

function amount(value: number, field: string): string {
  if (field === 'before') return longTime(value)
  if (field === 'monthlyTokens') return t('{n} tokens', { n: value })
  if (/minutes$/i.test(field)) return t('{n} minutes', { n: value })
  return /days$|olderThan/i.test(field) ? plural(value, '{n} day', '{n} days') : number(value)
}

/** A rule has one list of feeds and folders on its page. When it is empty, the rule is about all of them. */
function withPlaces(value: unknown, before: unknown): unknown {
  const { spec, ...rest } = fieldsOf(value)
  if (!isRecord(spec) || !(spec.feeds || spec.folders)) return value
  const old = fieldsOf(fieldsOf(before).spec)
  const { feeds = old.feeds, folders = old.folders, ...others } = spec
  return { ...rest, spec: { ...others, places: [folders, feeds].flat().filter(Boolean) } }
}

/**
 * What exactly would be changed, as pairs of a name and a value, from what it is now to what it becomes. Each value has
 * room for so many letters.
 */
export function askLines(asked: Asked, room = Number.POSITIVE_INFINITY): Line[] {
  const { name, names, isNewFolder } = asked
  const before = withPlaces(asked.before, asked.before)
  const input = withPlaces(asked.input, asked.before)
  const cut = (text: string) => (text.length > room ? `${text.slice(0, room)}…` : text)
  // With something to compare, the sentence only says what it was called so far.
  const [, ...told]: unknown[] = before === undefined ? (sentences[name] ?? []) : []
  const lines: Line[] = []
  const walk = (value: unknown, now: unknown, path: string[]) => {
    if (isRecord(value)) {
      for (const [field, inner] of Object.entries(value))
        if (path.length > 0 || !(isAbout(field) || told.includes(field)))
          walk(inner, fieldsOf(now)[field], [...path, field])
      return
    }
    // Something new only says what it has, and a change only what gets different, also what it takes away.
    if (before === undefined ? isEmpty(value) : isSame(value, now)) return
    const next = cut(inWords(value, path, names))
    const old = before === undefined ? next : cut(inWords(now, path, names))
    const text = old === next ? next : t('{old} → {next}', { old, next })
    lines.push([
      nameOf(path),
      path.at(-1) === 'folder' && isNewFolder ? t('{name} (new)', { name: text }) : text,
    ])
  }
  if (name !== 'feeds.move') walk(input, before, [])
  const all = namesIn(asked)
  return isLongList(asked, all) ? [[t('All'), cut(all.join(', '))], ...lines] : lines
}

/** A long question starts short, but says so. Nobody should agree to something they were not shown. */
export function useAskLines(asked: Asked) {
  const [isOpen, setOpen] = useState(false)
  const all = askLines(asked)
  const short = askLines(asked, 400).slice(0, 12)
  const isLong = !isOpen && !isSame(short, all)
  return { lines: isLong ? short : all, more: isLong ? () => setOpen(true) : undefined }
}
