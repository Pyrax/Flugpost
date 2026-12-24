# Plugins

Twelve plugins come with the app. Add them with one tap under Settings, Plugins. A plugin is one small file, so you can also write your own and install it by its address or from a file.

| Plugin           | What it does                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| Vulnerabilities  | Finds CVE numbers in your articles, with the chance of an attack (FIRST) and known attacks (CISA) |
| Indicators       | Collects addresses, domains and hashes from reports about attacks, to copy or save                |
| Discussions      | Shows where people talk about an article: Hacker News, Lemmy, Lobsters                            |
| Background       | Explains names with Wikipedia and shows what your feeds wrote about them before                   |
| Reading plan     | Picks unread articles that fit into the time you have                                             |
| Weekly review    | Your bookmarks and notes of the week as one Markdown page                                         |
| Magazine         | Many articles in one file, for a Kindle, another e-reader or the printer                          |
| Cite             | Copies a citation, BibTeX or a Markdown link                                                      |
| Web archive      | Opens the saved copy at the Internet Archive, or saves one there                                  |
| Trends           | The words that fill your headlines                                                                |
| Rediscover       | Five articles from the past                                                                       |
| Reading calendar | A year of reading, one square for each day                                                        |

Their code is in [apps/web/public/plugins](../apps/web/public/plugins). Each one is a good start for your own.

## Write one

A plugin has a manifest and a script next to it.

```json
{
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

| Field                  | Meaning                                                                                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `commands`             | Commands the code may call, the same as in the [HTTP API](markdown.md#http-api)                                                                          |
| `hosts`                | Hosts the code may contact, such as `api.example.com` or `*.example.com`                                                                                 |
| `hooks.page`           | `{ "title": "Trends" }` adds a page                                                                                                                      |
| `hooks.articlePanel`   | `true` gives the plugin a place below every article. It stays hidden until the code shows something                                                      |
| `hooks.articleActions` | Entries in the menu of an article                                                                                                                        |
| `hooks.newArticles`    | `true` calls the plugin with articles that arrive while the app is open                                                                                  |
| `settings`             | Fields for the person to fill in: `id`, `label`, `kind` (`text`, `password`, `number`, `switch` or `choice` with `options`), and maybe `hint`, `default` |
| `theme`                | Colors, see below                                                                                                                                        |
| `code` or `main`       | The code itself, or its address next to the manifest                                                                                                     |

### The code

| Call                                | What it does                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------- |
| `flugpost.on(hook, run)`            | Listens to `page`, `articlePanel`, `articleAction` or `newArticles`                          |
| `flugpost.show(html)`               | Fills the page or the panel and returns its element, for example to listen to clicks         |
| ``flugpost.html`<b>${text}</b>`` `` | Builds HTML. Values are escaped, so a headline can never become code                         |
| `flugpost.call(command, input)`     | Returns what the command returns                                                             |
| `flugpost.fetch(url, options)`      | Loads something from a named host: `ok`, `status`, `text` and `json()`. CORS does not matter |
| `flugpost.settings`                 | What the person chose                                                                        |
| `flugpost.copy(text)`               | Copies                                                                                       |
| `flugpost.save(name, text)`         | Saves a file                                                                                 |
| `flugpost.open(target)`             | Opens a link, or an article by its id. `<a data-article="…">` does the same                  |
| `flugpost.toast(text)`              | Shows a short message                                                                        |

`articlePanel` and `articleAction` receive `{ article }` with `id`, `title`, `url`, `excerpt`, `author`, `publishedAt`, `feedTitle`, `lang`, `words`, `tags`, `text` and `markdown`.

Headings, buttons, links, `.muted`, `.row` and `nav` already look like the app. The colors of the theme are there as `--panel`, `--ink`, `--muted`, `--line`, `--accent`, `--on-accent` and `--alert`.

### What it cannot do

The code runs in a closed frame without access to the app, cookies or storage. It reaches only the commands and hosts it named, and the person sees both before installing. Commands for accounts, settings, sync, the assistant and those that delete something are never available. A plugin that works in the background cannot copy, save or open anything.

Pages, panels and actions need a browser, so they are not in the phone app.

## Themes

A theme takes the layout of a built-in one and changes its colors. It needs no code.

```json
{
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

`base` is `altitude`, `night-market`, `airship`, `station` or `archive`. `picture: false` puts the color `scrim` in the place of the picture. All names are in [packages/themes/src/index.ts](../packages/themes/src/index.ts). On the phone, such a theme keeps the colors of its base.
