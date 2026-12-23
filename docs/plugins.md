# Plugins and themes

A plugin is one JSON file. Install it under Settings, Plugins by its address or from a file. Two come with the app and show how it works: [Trends](../apps/web/public/plugins/trends.json) adds a page, [Paper](../apps/web/public/plugins/paper.json) is a theme.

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
  "main": "read-later.js"
}
```

```js
flugpost.on('articleAction', async ({ article }) => {
  await fetch('https://api.example.com/items', {
    method: 'POST',
    body: JSON.stringify({ url: article.url, text: article.markdown }),
  })
  await flugpost.call('articles.mark', { ids: [article.id], read: true })
  flugpost.toast('Sent')
})
```

## What a plugin says about itself

| Field                  | Meaning                                                                         |
| ---------------------- | ------------------------------------------------------------------------------- |
| `commands`             | Commands the code may call, the same as in the [HTTP API](markdown.md#http-api) |
| `hosts`                | Hosts the code may contact, such as `api.example.com` or `*.example.com`        |
| `hooks.articleActions` | Buttons in the menu of an article                                               |
| `hooks.page`           | `{ "title": "Trends" }` adds a page to the navigation                           |
| `hooks.newArticles`    | `true` calls the plugin with articles that arrive while the app is open         |
| `theme`                | A built-in theme as `base`, with other colors for `light` and `dark`            |
| `code` or `main`       | The code itself, or its address next to the manifest                            |

## What the code can do

- `flugpost.on(hook, run)` with the hooks `articleAction`, `page` and `newArticles`
- `flugpost.call(command, input)` returns what the command returns
- `flugpost.toast(text)` shows a short message
- A page is the plugin's own document. The colors of the theme are there as `--panel`, `--ink`, `--muted`, `--line`, `--accent`, `--on-accent` and `--font`.

## What it cannot do

The code runs in a closed frame without access to the app, cookies or storage. It reaches only the commands and hosts it named, and the person sees both before installing. Commands for accounts, settings, sync, the assistant and those that delete something are never available.

Actions and pages need a browser, so they are not in the phone app. There, a theme keeps the colors of the theme it is based on.
