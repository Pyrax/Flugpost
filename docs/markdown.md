# Markdown and other programs

Bookmarks, notes and summaries are plain Markdown files with properties at the top:

```text
---
title: "Night trains return to eleven European cities"
source: "https://hafenpost.example/night-trains"
author: "Ines Halvorsen"
publisher: "Hafenpost"
published: "2026-12-23"
saved: "2026-12-23"
tags: ["flugpost"]
---

# Night trains return to eleven European cities

[Hafenpost](https://hafenpost.example/night-trains)

## Note

Book before March.

## Article

The first line starts in March. …
```

An article that people discuss elsewhere, such as on Hacker News, also has the address of that page as `discussion`.

## A folder

Choose a folder under Settings, Markdown and Obsidian. New bookmarks, notes and summaries appear there by themselves, in `Articles` and `Summaries`. By the property `flugpost`, the app knows a summary again, because there may be several of the same day.

- **Obsidian**: choose a folder in your vault. With the name of the vault, every article also gets an "Open in Obsidian" button. On an iPhone, your vaults are in the folder "Obsidian" under "On My iPhone" or "iCloud Drive".
- **Logseq, Zettlr, Hugo, a Git repository**: the same files work everywhere.
- In the browser the folder is on your computer (Chrome and Edge) or on the server, if it has `FLUGPOST_FOLDER`. After a restart, Chrome and Edge want you to allow the folder on your computer again. Flugpost says so, and what was missing follows then.

A filter under Settings, Muting and filters can bookmark articles for you, so that everything about a topic ends up in your notes.

Flugpost never touches a file you changed, moved or deleted. It belongs to you from then on.

## A network drive

A Flugpost server is also a drive for the file manager of a computer, like Nextcloud. Everyone finds their own articles there, each as a Markdown file, and nothing has to be installed. In a company with one server, that is all a computer needs.

**Connect a computer** under Settings, Markdown and Obsidian shows the address, such as `https://news.example.org/dav`, and a password for this computer.

| System       | Where to enter them                                                                                                                |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Linux, GNOME | Settings, Online Accounts, WebDAV. Or in Files under Network, which was once called Other Locations: `davs://news.example.org/dav` |
| Linux, KDE   | At the top of Dolphin: `webdavs://news.example.org/dav`                                                                            |
| Windows      | Explorer, This PC, Map network drive                                                                                               |
| macOS        | Finder, Go, Connect to Server                                                                                                      |

```text
Bookmarks/2026-12/2026-12-23 Night trains return to eleven European cities.md
Feeds/Europe/Hafenpost/2026-12/2026-12-23 Night trains return to eleven European cities.md
Summaries/2026-12/2026-12-23 The day in short.md
```

`Europe` is a folder of feeds. What you wrote a note about is in `Bookmarks` too. A new article is there as soon as the file manager looks again, and one that Flugpost cleans up goes. The switches and tags on the same page count here as well.

- **It can only be read.** Copy a file to change it. Most programs say so when they cannot save. On GNOME, some do not, and what they saved is lost.
- **The files are on the server** and come when you open them. Without a connection there are none, unless you [copy them](#a-copy-on-the-computer).
- **Of a teaser**, the rest comes from the website, if whole articles are switched on under Settings, Reading. That takes a moment and begins when the article is new and its folder is opened, or when the file is. So a file can be longer the next time.
- **Emails** are only there if their feed has **Allow AI and connected services** switched on.
- **The password** is a key like those for [scripts](#http-api), and whoever has it can also change your feeds, articles and settings. Sign out a lost computer under Settings, Devices and account. The password of your account does not open the drive.
- **Windows** needs an address with HTTPS and a certificate it trusts. Microsoft no longer develops the part of Windows that opens such drives, but still ships it.
- **Obsidian** wants to write into its vault, so give it a copy or one of the [folders](#a-folder) above.
- **If something in front of the server** has a sign-in of its own, such as a web server or Cloudflare Access, it has to let `/dav` through, because a file manager can only sign in once. Windows asks at `/` first, so there it may not work even then.

It is WebDAV, so any program for that works too. It was tried with GNOME, rclone and davfs2 on Linux, and not yet on Windows and macOS.

### A copy on the computer

A program such as [rclone](https://rclone.org/webdav/) keeps a folder up to date that also works without a connection. The second line belongs into a timer, such as once a day.

```sh
rclone config create flugpost webdav url=https://news.example.org/dav vendor=other user=me pass="$KEY" --obscure
rclone copy --update flugpost:Bookmarks ~/News
```

It brings what is new or has changed, and deletes nothing. If you change a file yourself, it stays like that until the article changes on the server too. Then your changes are lost, so write into files of your own. Whole articles may arrive while it runs. It then reports that a file is corrupted, and fetches it again by itself.

## Other programs

Notion, Readwise, Todoist, Telegram, n8n and [many more](connectors.md) can be connected under Settings, Connections.

## HTTP API

What the app does with your feeds, articles, summaries and settings can also be done by a script, if you have a server. Create a key under Settings, Devices and account. It does not open accounts, passwords, keys, plugins, mailboxes, the setup of AI and connected services, chats with the assistant, or the import and export of everything.

```sh
curl https://news.example.org/api/call/articles.list \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{ "view": "unread", "limit": 10 }'
```

Useful commands: `articles.list`, `articles.get`, `articles.mark`, `articles.note`, `feeds.add`, `summaries.create`, `markdown.get`, `markdown.changes`. The full list with all inputs is in [`packages/core/src/commands`](../packages/core/src/commands). The ones with `access` need a person who is signed in.

### A script that fetches files

`markdown.changes` returns everything saved since a point in time and where to continue.

```js
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const since = Number(await readFile('.flugpost', 'utf8').catch(() => 0))
const response = await fetch('https://news.example.org/api/call/markdown.changes', {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.KEY}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ since }),
})
const { files, until } = await response.json()
for (const { path, content } of files) {
  const file = join('vault', path)
  await mkdir(dirname(file), { recursive: true })
  // "wx" leaves files alone that are already there.
  await writeFile(file, content, { flag: 'wx' }).catch(() => {})
}
await writeFile('.flugpost', String(until))
```

## MCP

A server is also an MCP server, so Claude, Codex or any other client can read your feeds, search, bookmark, write notes and sort your feeds into folders. For Claude Code:

```sh
claude mcp add --transport http flugpost https://news.example.org/mcp --header "Authorization: Bearer $KEY"
```

Flugpost tells such a program which tools change something and that it should ask you first. Whether it does is up to the program: one that may run everything without asking does so here too. The [assistant in the app](ai.md#what-the-assistant-can-do-for-you) can never get around the question.
