# Connections

## Bring things in

Under Feeds, Discover, Follow by name, you choose a service and type a name. Nobody has to look for the address of a feed. The search field understands links to these services too, and short forms such as `@name@mastodon.social`.

| Kind            | Services                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| News and blogs  | Google News, Bing News, Substack, Medium, WordPress, Tumblr, Wikipedia, Open RSS, RSSHub                                            |
| Video and audio | YouTube, Podcasts, Vimeo, SoundCloud                                                                                                |
| Social          | Mastodon, Telegram channels, Bluesky, Lemmy, Hacker News, Google Trends, Lobsters, Discourse                                        |
| Development     | GitHub, GitLab, Codeberg and Forgejo, npm, PyPI, crates.io, Packagist, RubyGems, NuGet, Status pages, Stack Overflow, DEV Community |
| Security        | New vulnerabilities, Security mailing lists                                                                                         |
| Science         | arXiv, bioRxiv and medRxiv                                                                                                          |
| Leisure         | Steam, Letterboxd, Flickr, News about shares                                                                                        |

A project brings its own list: choose its `package.json`, `composer.json`, `requirements.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `Gemfile`, `.csproj` or an SBOM (CycloneDX or SPDX as JSON), and the new versions of its packages appear in the folder Releases.

A website without a feed can be followed too: Flugpost looks for the list of articles on the page. Podcasts and videos play inside the article.

### Emails

A newsletter has no feed, but it has your address. Under Feeds, Discover, choose **Emails** and connect the mailbox. Then choose which emails become a feed: a folder of the mailbox, one or more senders, and words in the subject. All of them can be combined, so “only the weekly issue of this one sender” works. A preview shows at once which emails fit. A feed begins with the newest 50 of them and later takes up to 200 at a time. If more arrive between two visits, such as while your phone was off, the older ones stay in the mailbox only. One mailbox can have as many of these feeds as you like.

- **Only reading.** Flugpost opens the mailbox read-only and has no command that deletes, moves, answers or marks an email. What you read here stays unread there.
- **Where it works:** in the apps for Linux and Android and on your own server. A page in the browser cannot open a mailbox by itself, so [Flugpost without a server](browser.md) cannot either. Each device connects on its own, because neither the password nor the emails are synced.
- **Text and pictures.** Flugpost loads the text of an email and the pictures inside of it, up to about 4 MB each and 12 MB at a time (1.4 MB and 3 MB on Cloudflare). Where one is larger, of a rare kind or not here within a minute, the text says so and what the sender wrote about it. A file or a service that you send an email to gets it without these pictures. Attachments are only named.
- **Private at first.** No AI, plugin or connected service gets these emails, and pictures from the web wait for a tap. [Privacy](privacy.md#emails) has the details.

| Mailbox                                      | What it needs                                                                                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gmail, iCloud, Yahoo, AOL, Fastmail, Telekom | A password that you make for Flugpost alone. For most of them, the window links to the right page. Google and Apple offer it once two-step verification is on. |
| GMX, WEB.DE, mail.com                        | Your usual password, after you allowed POP3 and IMAP in the settings of the mailbox.                                                                           |
| Posteo, mailbox.org, freenet and most others | Your usual password. Flugpost finds the server by itself or asks for its name. It has to offer IMAP over TLS, usually at port 993.                             |
| Outlook.com, Hotmail, Proton, Tuta           | Does not work yet. They let no other program in with a password.                                                                                               |

In the app for Linux, a mail server on the same computer may have a certificate that it made itself, so Proton works through Proton Mail Bridge: choose SSL for IMAP there, and enter its address as the mail server, such as `127.0.0.1:1143`.

## Send things out

Under Settings, Connections, you choose a service, enter what it asks for and get a test message. For every connection you decide what goes there on its own: bookmarks with notes, summaries, alerts or new articles. Everything can also be sent one at a time from the menu of an article.

| Kind                     | Services                                                                                                                                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read later and bookmarks | Instapaper, Karakeep, linkding, Linkwarden, Pinboard, Raindrop.io, Readeck, Readwise Reader, wallabag                                                                                                      |
| Notes and files          | BookStack, Buttondown (drafts), Confluence, GitHub (Markdown files), Joplin, Logseq, Memos, Nextcloud Notes, Notion, Obsidian (Local REST API), Outline, SiYuan, Trilium Notes, WordPress (drafts), Zotero |
| Tables                   | Airtable, Baserow, Coda, Grist, NocoDB                                                                                                                                                                     |
| Chats                    | Discord, Google Chat, Lark or Feishu, Matrix (Element), Mattermost or Rocket.Chat, Microsoft Teams, Nextcloud Talk, Signal, Slack, Telegram, Webex, Zulip                                                  |
| Notifications            | Apprise, Bark, Email, Gotify, Home Assistant, ntfy, Pushbullet, Pushover                                                                                                                                   |
| Tasks and issues         | Asana, ClickUp, Forgejo or Gitea issues, GitHub issues, GitLab issues, Jira, Linear, monday.com, OpenProject, Redmine, Todoist, Trello, Vikunja, YouTrack                                                  |
| Security teams           | Elasticsearch or OpenSearch, MISP, PagerDuty, Splunk, TheHive                                                                                                                                              |
| Social networks          | Bluesky, Mastodon                                                                                                                                                                                          |
| Automation               | Any other service, IFTTT, Make, n8n, Power Automate, Webhook, Zapier                                                                                                                                       |

Keys stay on your device or your server and are never shown again. When a service does not answer, Flugpost tries again later and tells you if something could not be sent. Sometimes a message arrives and only the answer gets lost. Services that recognize a message by its id do not take it twice, and in most places that keep things, Flugpost looks first whether it is there already. In other chats and notifications, such a message can arrive twice.

### Programs on your own computer

Obsidian, Joplin, Logseq, Trilium, SiYuan and the bridge for Signal run next to you. The desktop app reaches them at `127.0.0.1` right away.

On a phone or a server, `127.0.0.1` is the phone or the server itself. On a phone, do the first two of these three things, and be in the same network. A server needs all three:

1. The program listens on the network and not only on its own computer. Most have a setting for that. Joplin has none and needs a tunnel, for example with SSH.
2. You enter the address of that computer, such as `http://192.168.1.20:27123`.
3. The administrator allows it: `FLUGPOST_ALLOW_PRIVATE_NETWORK=192.168.1.20:27123`. Several addresses are separated by commas.

For Obsidian and Logseq, a [folder of Markdown files](markdown.md) often is the shorter way.

### Any other service

**Any other service** sends the request that you write. These words are replaced in the address and the content: `{title}`, `{url}`, `{text}`, `{markdown}`, `{note}`, `{outlet}`, `{tags}` and `{date}`. `{delivery}` stays the same when something is sent again because an answer got lost, and it can also stand in a header, such as `Idempotency-Key: {delivery}`.

```json
{
  "title": "{title}",
  "link": "{url}",
  "labels": ["news", "{outlet}"]
}
```

**Webhook** sends everything there is as JSON, without any setting: `id`, `kind` (`article`, `summary`, `alert` or `news`), `title`, `url`, `text`, `markdown`, `tags`, `note`, `outlet`, `author`, `image`, `publishedAt`, `path` and `delivery`. Where an AI wrote something, `ai` says what, and `originalTitle` is the title of the website. That is the quickest way into n8n, Node-RED, Zapier, Make or a script. The `id` stays the same when an article is sent again, for example with a new note, but an alert has one of its own. The `delivery` stays the same for every try to send the same thing, so whatever comes with a known one can be left out. A [JSON Schema](schemas.md) describes all of it.

For a service that only needs a link, such as a page with a share button, add your own link under Settings, Connections, for example `https://links.example.org/add?url={url}`.

## Write a connector

A connector is one object with its fields, a help text and a function that sends one item. A service should not get anything twice when only its answer got lost: give it the `delivery` of the item as an id if it recognizes one, or add a function that finds an item there. They are in [packages/core/src/connectors](../packages/core/src/connectors), and every platform shows a new one without more code. A source is one entry in [packages/core/src/feed/sources](../packages/core/src/feed/sources), often without a line of code: a name, an example and the pattern of its address.

[Plugins](plugins.md) add pages, panels and article actions without changing Flugpost. Programs and assistants can use the [HTTP API and MCP](markdown.md).
