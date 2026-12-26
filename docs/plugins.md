# Plugins

Twenty-one plugins come with the app. Add them with one tap under Settings, Plugins. A plugin is one small file, so you can also write your own and install it by its address or from your computer. When the code is in a file of its own, choose both files together.

| Plugin           | What it does                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| Background       | Explains names with Wikipedia and shows what your feeds wrote about them before                   |
| Who writes this  | Who owns the outlet of an article, where it is based and since when it exists (Wikidata)          |
| Studies          | The studies an article is based on, and if one was withdrawn (Crossref, Retraction Watch)         |
| Discussions      | Shows where people talk about an article: Hacker News, Lemmy, Lobsters                            |
| Units            | Miles, Fahrenheit and pounds as kilometres, Celsius and kilograms, or the other way round         |
| Dates            | Dates that are still to come in an article, to save for your calendar                             |
| Web archive      | Opens the saved copy at the Internet Archive, or saves one there                                  |
| Reading plan     | Picks unread articles that fit into the time you have                                             |
| Who was first    | Which of your feeds had a story first, and how much later the others came                         |
| Trends           | The words that fill your headlines                                                                |
| Rediscover       | Five articles from the past                                                                       |
| Reading calendar | A year of reading, one square for each day                                                        |
| Weekly review    | Your bookmarks and notes of the week as one Markdown page                                         |
| Magazine         | Many articles in one file, for a Kindle, another e-reader or the printer                          |
| Cite             | Copies a citation, BibTeX or a Markdown link                                                      |
| Blogroll         | The feeds you recommend as HTML, Markdown or OPML                                                 |
| My software      | News about the software you use: from a list, an SBOM file (CycloneDX, SPDX) or Dependency-Track  |
| Vulnerabilities  | Finds CVE numbers in your articles, with the chance of an attack (FIRST) and known attacks (CISA) |
| Indicators       | Collects addresses, domains and hashes from reports about attacks, to copy or save                |
| Releases         | New versions from your feeds, with major versions and security fixes marked                       |
| Repositories     | The GitHub projects an article links to: what they do, how alive they are, their license          |

Their code is in [apps/web/public/plugins](../apps/web/public/plugins). Each one is a good start for your own.

## Updates

Plugins that come with the app follow its version: when an update of Flugpost brings a new one, it takes the place of the old one by itself. Your settings, the switch and what the plugin kept stay. When the new version wants to do more than you have allowed, such as ask another website, a message says so once. The old one goes on until you tap **Update** at the plugin and agree.

Others stay as they are. Install one again from the same address to get its newest version.

## On your other devices

A plugin runs only where you installed it. When your devices [sync](sync.md), each one also tells the others which plugins and themes it has: the name, the version, the commands they use, and the address they came from. Code, settings, keys and what a plugin kept never leave the device.

What another device has and this one lacks is under **On your other devices** in Settings, Plugins, and themes also under Settings, Appearance. Nothing is installed without your tap, and you see what a plugin from an address may do first. One that came from a file needs that file again. What you have removed here is not offered here again, and neither is what this version of Flugpost cannot run. The list of a device that you no longer use stays, so a new phone gets the offers of the old one.

## When one does not work

A plugin that fails or does not finish within a minute has a line in Settings, Plugins: what went wrong and when. The line goes away once the plugin works again, and the switch next to it turns the plugin off. If one that works below articles or in the background fails three times in a row, a message says so once.

On most devices, plugins share the processor time of the app, so code that never ends stops all of Flugpost. After you have closed and opened it again, that plugin is switched off, and its line says why. Some browsers, such as Chrome on a computer, let Flugpost go on. Then it only holds up the other plugins, and after ten seconds it is switched off too.

## Write one

A plugin has a manifest and a script next to it.

```json
{
  "$schema": "https://pyrax.github.io/Flugpost/schemas/plugin.schema.json",
  "flugpost": 1,
  "id": "read-later",
  "name": "Read later",
  "version": "1.0.0",
  "description": "Sends an article to my reading list.",
  "commands": ["articles.mark"],
  "hosts": ["api.example.com"],
  "hooks": { "articleActions": [{ "id": "send", "title": "Send to my list" }] },
  "settings": [{ "id": "token", "label": "Access token", "kind": "password" }],
  "main": "read-later.js"
}
```

```js
flugpost.on('articleAction', async ({ article }) => {
  await flugpost.fetch('https://api.example.com/items', {
    method: 'POST',
    headers: { Authorization: `Bearer ${flugpost.settings.token}` },
    body: JSON.stringify({ url: article.url, text: article.markdown }),
  })
  await flugpost.call('articles.mark', { ids: [article.id], read: true })
  flugpost.toast('Sent')
})
```

### The manifest

With the line `$schema`, an [editor](schemas.md#in-an-editor) explains and checks all of it while you type. The app does not need that line.

| Field                  | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `commands`             | Commands the code may call, the same as in the [HTTP API](markdown.md#http-api)                                                                                                                                                                                                                                                                                                                                                                                        |
| `hosts`                | Hosts the code may contact, such as `api.example.com` or `*.example.com`                                                                                                                                                                                                                                                                                                                                                                                               |
| `hooks.page`           | `{ "title": "Trends" }` adds a page                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `hooks.articlePanel`   | `true` gives the plugin a place below every article. It stays hidden until the code shows something                                                                                                                                                                                                                                                                                                                                                                    |
| `hooks.articleActions` | Entries in the menu of an article                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `hooks.newArticles`    | `true` calls the plugin with articles that arrive while the app is open                                                                                                                                                                                                                                                                                                                                                                                                |
| `settings`             | Fields for the person to fill in: `id`, `label`, `kind` (`text`, `lines`, `password`, `number`, `switch`, `address` or `choice` with `options`), and maybe `hint`, `default`. The code may contact an `address` once the person has entered it, also in their own network. It arrives complete and without a slash at the end, such as `http://dtrack.lan:8080`. The `options` of a `choice` are pairs of value and name: `[["day", "One day"], ["week", "One week"]]` |
| `theme`                | Colors, see below                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `code` or `main`       | The code itself, or its address next to the manifest                                                                                                                                                                                                                                                                                                                                                                                                                   |

### The code

| Call                                | What it does                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| `flugpost.on(hook, run)`            | Listens to `page`, `articlePanel`, `articleAction` or `newArticles`                              |
| `flugpost.show(html)`               | Fills the page or the panel and returns its element, for example to listen to clicks             |
| ``flugpost.html`<b>${text}</b>`` `` | Builds HTML. Values are escaped, so a headline can never become code                             |
| `flugpost.call(command, input)`     | Returns what the command returns                                                                 |
| `flugpost.articles(input, most)`    | Goes through all pages of `articles.list`: `articles`, and `isCut` if there are more than `most` |
| `flugpost.all(items, run)`          | Like `Promise.all`, eight at a time. What fails is left out                                      |
| `flugpost.fetch(url, options)`      | Loads something from a named host: `ok`, `status`, `text` and `json()`. CORS does not matter     |
| `flugpost.keep(value)`              | Keeps something until the next start: anything that fits into JSON, up to one megabyte           |
| `flugpost.kept`                     | What was kept, or `null`                                                                         |
| `flugpost.locale`                   | How the app writes dates and numbers, such as `en-DE`, for `toLocaleDateString` and others       |
| `flugpost.settings`                 | What the person chose                                                                            |
| `flugpost.copy(text)`               | Copies                                                                                           |
| `flugpost.save(name, text)`         | Saves a file                                                                                     |
| `flugpost.open(target)`             | Opens a link, or an article by its id. `<a data-article="…">` does the same                      |
| `flugpost.toast(text)`              | Shows a short message                                                                            |

The keys of the app, such as `?`, also work on the page of a plugin. Code that uses a key itself calls `event.preventDefault()`.

`articleAction` receives `{ action, article }`, where `action` is the `id` of the entry. `articlePanel` receives `{ article }`. An article has `id`, `title`, `url`, `excerpt`, `author`, `publishedAt`, `feedTitle`, `lang`, `words`, `tags`, `text` and `markdown`. `newArticles` receives `{ articles }`, up to 50 as `articles.list` returns them: with `title` and `excerpt`, but without the text.

What your code throws stands at the plugin in Settings, Plugins, also when it is thrown before the first `flugpost.on` or after a click. On a page and after a tap in a menu, it is also shown right away. `flugpost.fetch` and `flugpost.call` throw when a website cannot be reached or something is not allowed. Each hook has a minute to finish, so do not wait in it for the person.

Headings, buttons, links, `.muted`, `.row` and `nav` already look like the app. The colors of the theme are there as `--panel`, `--ink`, `--muted`, `--line`, `--accent`, `--on-accent` and `--alert`.

### What it cannot do

The code runs in a closed frame without access to the app, cookies or storage. It reaches only the commands and hosts it named, and the person sees both before installing. Commands for accounts, settings, sync, the assistant and those that delete something are never available. A plugin that works in the background cannot copy, save or open anything, and any other does so only right after a click on something of its own. Otherwise the person is asked. Frames and WebRTC do not work inside of it.

## Themes

A theme takes the layout of a built-in one and changes its colors. It needs no code.

```json
{
  "$schema": "https://pyrax.github.io/Flugpost/schemas/plugin.schema.json",
  "flugpost": 1,
  "id": "harbor",
  "name": "Harbor",
  "version": "1.0.0",
  "theme": {
    "base": "altitude",
    "picture": false,
    "light": { "accent": "#0B5C6B", "scrim": "#0B3A44" },
    "dark": { "accent": "#7FD0DB", "scrim": "#04181C" }
  }
}
```

`base` is `airship`, `night-market`, `station`, `archive`, `globe`, `altitude`, `circuit` or `data-center`. `picture: false` leaves the picture out. The color `scrim` takes its place, except in `station`, `archive` and `night-market`. The apps [download the pictures](development.md#themes-on-demand) of `globe`, `altitude`, `circuit` and `data-center` when somebody chooses a theme that shows them. All names are in [packages/themes/src/index.ts](../packages/themes/src/index.ts).
