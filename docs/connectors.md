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

Keys stay on your device or your server and are never shown again. When a service does not answer, Flugpost tries again later and tells you if something could not be sent.

### Programs on your own computer

Obsidian, Joplin, Logseq, Trilium, SiYuan and the bridge for Signal run next to you. The desktop app reaches them at `127.0.0.1` right away.

On a server, `127.0.0.1` is the server itself. There you need three things:

1. The program listens on the network and not only on its own computer. Most have a setting for that. Joplin has none and needs a tunnel, for example with SSH.
2. You enter the address of that computer, such as `http://192.168.1.20:27123`.
3. The administrator allows it: `FLUGPOST_ALLOW_PRIVATE_NETWORK=192.168.1.20:27123`. Several addresses are separated by commas.

For Obsidian and Logseq, a [folder of Markdown files](markdown.md) often is the shorter way.

### Any other service

**Any other service** sends the request that you write. These words are replaced in the address and the content: `{title}`, `{url}`, `{text}`, `{markdown}`, `{note}`, `{outlet}`, `{tags}` and `{date}`.

```json
{
  "title": "{title}",
  "link": "{url}",
  "labels": ["news", "{outlet}"]
}
```

**Webhook** sends everything there is as JSON, without any setting: `id`, `kind` (`article`, `summary`, `alert` or `news`), `title`, `url`, `text`, `markdown`, `tags`, `note`, `outlet`, `author`, `image`, `publishedAt` and `path`. That is the quickest way into n8n, Node-RED, Zapier, Make or a script. The `id` stays the same when an article is sent again, for example with a new note.

For a service that only needs a link, such as a page with a share button, add your own link under Settings, Connections, for example `https://links.example.org/add?url={url}`.

## Write a connector

A connector is one object with its fields, a help text and a function that sends one item. They are in [packages/core/src/connectors](../packages/core/src/connectors), and every platform shows a new one without more code. A source is one entry in [packages/core/src/feed/sources](../packages/core/src/feed/sources), often without a line of code: a name, an example and the pattern of its address.

[Plugins](plugins.md) add pages, panels and article actions without changing Flugpost. Programs and assistants can use the [HTTP API and MCP](markdown.md).
