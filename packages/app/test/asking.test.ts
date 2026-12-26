import { describeCommands, type Pending } from '@flugpost/core'
import { expect, test, vi } from 'vitest'
import { askLines, askText } from '../src/asking.ts'

vi.stubGlobal('navigator', { language: 'en-US' })

const names = { a: 'Kernel Weekly', b: 'Hafenpost', f: 'Tech', r: 'Flaws' }
const asked = (name: string, input: object, more: Partial<Pending> = {}): Pending => ({
  callId: '1',
  name,
  input,
  summary: describeCommands().find((command) => command.name === name)?.summary ?? '',
  names,
  ...more,
})
const said = (...question: Parameters<typeof asked>) => {
  const pending = asked(...question)
  return [askText(pending), ...askLines(pending).map((line) => line.join(': '))]
}

test('says in one sentence what happens to which feeds', () => {
  expect(
    said(
      'feeds.move',
      { ids: ['a', 'b'], folder: 'Rare' },
      { isNewFolder: true, before: { b: 'News' } },
    ),
  ).toEqual(['Put into the new folder “Rare”: Kernel Weekly, Hafenpost (now in “News”)'])
  expect(said('feeds.move', { ids: ['a'], folder: '' }, { before: { a: 'News' } })).toEqual([
    'Take out of the folder: Kernel Weekly (now in “News”)',
  ])
  const many = Array.from({ length: 8 }, (_, index) => `x${index}`)
  expect(said('feeds.move', { ids: many, folder: 'Rare' }, { before: {} })).toEqual([
    'Put into the folder “Rare”: 8 feeds',
    `All: ${many.join(', ')}`,
  ])
  expect(said('folders.add', { name: 'Rare' })).toEqual(['Create the folder “Rare”'])
  expect(said('feeds.remove', { id: 'a' })).toEqual(['Unsubscribe from Kernel Weekly'])
  expect(
    said('feeds.add', { url: 'https://a.example/feed', folder: 'Rare' }, { isNewFolder: true }),
  ).toEqual(['Add a feed', 'Address: https://a.example/feed', 'Folder: Rare (new)'])
})

test('says from what to what a setting changes, in the words of the settings', () => {
  const before = {
    mode: 'light',
    theme: 'altitude',
    keepDays: 90,
    refreshMinutes: 45,
    wifiOnly: false,
    wholeArticles: true,
    digests: { topics: ['Space'], at: '07:00' },
    ai: { language: '' },
  }
  const input = {
    mode: 'dark',
    theme: 'night-market',
    keepDays: 30,
    refreshMinutes: 60,
    wifiOnly: true,
    wholeArticles: false,
    digests: { topics: [], at: '07:00' },
    ai: { language: 'German' },
  }
  expect(said('settings.update', input, { before })).toEqual([
    'Change your settings',
    'Brightness: Light → Dark',
    'Theme: Altitude → Night market',
    'Keep read articles: 3 months → 1 month',
    'Check feeds: 45 minutes → Every hour',
    'Load news only on Wi-Fi: off → on',
    'Load whole articles by themselves: on → off',
    // Nobody should lose something that the question did not name. The time stays the same.
    'Summaries, Topics: Space → none',
    'AI, Translate titles and summaries into: Never → German',
  ])
})

test('writes a time of day like everywhere else', () => {
  const at = (quietFrom: string) => ({ notifications: { quietFrom } })
  expect(said('settings.update', at('21:00'), { before: at('22:00') })).toEqual([
    'Change your settings',
    'Notifications, Quiet hours from: 10:00 PM → 09:00 PM',
  ])
})

test('shows a name wherever a change has an id', () => {
  const before = {
    id: 'a',
    title: 'Kernel Weekly',
    folderId: null,
    options: { ai: { titles: null } },
  }
  const input = { id: 'a', title: '', folderId: 'f', options: { ai: { titles: 'always' } } }
  expect(said('feeds.update', input, { before })).toEqual([
    'Change the feed Kernel Weekly',
    'Name: Kernel Weekly → the one the publisher chose',
    'Folder: none → Tech',
    'AI, Rewrite titles: as everywhere → Always',
  ])
  const spec = { terms: ['CVE'], folders: ['f'], feeds: [] }
  expect(said('rules.save', { kind: 'alert', name: 'Flaws', spec })).toEqual([
    'Add the alert “Flaws”',
    'Words: CVE',
    'Where: Tech',
  ])
  expect(
    said('rules.save', { id: 'r', kind: 'mute' }, { before: { id: 'r', kind: 'alert' } }),
  ).toEqual(['Change the alert “Flaws”', 'What to do: Alert you → Hide the articles'])
  expect(
    said(
      'rules.save',
      { id: 'r', spec: { folders: [] } },
      { before: { id: 'r', kind: 'mute', spec: { folders: ['f'], feeds: [] } } },
    ),
  ).toEqual(['Change the filter “Flaws”', 'Where: Tech → In every feed'])
  expect(said('rules.remove', { id: 'r' }, { before: { kind: 'alert' } })).toEqual([
    'Delete the alert “Flaws”',
  ])
  expect(said('articles.markAllRead', { folderId: 'f', olderThan: 7 })).toEqual([
    'Mark all of these as read',
    'Folder: Tech',
    'Older than: 7 days',
  ])
  // Some models fill every field.
  expect(said('articles.markAllRead', { folderId: '', query: '' })).toEqual([
    'Mark all articles as read',
  ])
  expect(said('articles.markAllRead', { undo: 1_798_000_000_000 })).toEqual([
    'Undo “Mark all as read”',
  ])
  expect(said('connections.send', { articleId: 'a', id: 'r' })).toEqual([
    'Send to Flaws: Kernel Weekly',
  ])
  expect(said('folders.sort', { ids: ['f', 'b', 'a', 'r', 'f', 'b'] })).toEqual([
    'Put the folders in this order: Tech, Hafenpost, Kernel Weekly, Flaws, Tech, Hafenpost',
  ])
  expect(said('packages.follow', { packages: [{ kind: 'npm', name: 'react' }] })).toEqual([
    'Follow the new versions of these packages',
    'Packages: npm react',
  ])
})

test('says what is lost, also when that is long', () => {
  const note = (text: string, before?: string) =>
    asked('articles.note', { id: 'a', text }, before ? { before: { id: 'a', text: before } } : {})
  expect(askText(note('Later'))).toBe('Write a note on: Kernel Weekly')
  expect(askText(note('Later', 'Mine'))).toBe('Replace your note on: Kernel Weekly')
  const long = note('Later', 'Mine '.repeat(200))
  expect(askLines(long, 10)).toEqual([['Text', 'Mine Mine … → Later']])
  // A word can be the name of something that every object has.
  expect(askLines(asked('settings.update', { digests: { topics: ['constructor'] } }))).toEqual([
    ['Summaries, Topics', 'constructor'],
  ])
  // Nobody should let an AI read private emails without knowing it.
  const mails = { options: { outside: true, pictures: true } }
  const closed = { options: { outside: null, pictures: null } }
  expect(askLines(asked('feeds.update', mails, { before: closed }))).toEqual([
    ['Allow AI and connected services', 'off → on'],
    ['Show pictures at once', 'off → on'],
  ])
  const hidden = { options: { onHome: false } }
  const shown = { options: { onHome: null } }
  expect(askLines(asked('folders.update', hidden, { before: shown }))).toEqual([
    ['Show on Home', 'on → off'],
  ])
  const off = { options: { ai: { language: '' } } }
  const before = { options: { ai: { language: null } } }
  expect(askLines(asked('feeds.update', off, { before }))).toEqual([
    ['AI, Translate titles and summaries into', 'as everywhere → Never'],
  ])
})

test('has a sentence of its own for every change that a person may ask for', () => {
  const fallsBack = describeCommands()
    .filter(({ asks }) => asks)
    .filter(({ name, summary }) => askText(asked(name, {})) === summary.replace(/:$/, ''))
    .map(({ name }) => name)
  // Did you add a command that changes something? Then say in src/asking.ts what a person agrees to.
  expect(fallsBack).toEqual([
    'feeds.import',
    'feeds.export',
    'home.visit',
    'notices.see',
    'articles.track',
    'summaries.mark',
  ])
})
