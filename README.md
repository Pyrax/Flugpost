<img src="docs/pictures/themes.webp" alt="Flugpost in five themes: Altitude, Night market, Airship, Station and Archive" width="100%">

# Flugpost

**Your news by airmail.** An open-source feed reader for the browser, Linux, Windows, Mac and Android. It runs on your own device or on a server of your own, and uses AI only where you want it.

**[Open it in your browser](https://pyrax.github.io/Flugpost/)**, without an account and without a server. Look around in the [demo](https://pyrax.github.io/Flugpost/?demo) with invented news, or read your own. All of it stays in your browser, and in [your own storage](docs/browser.md) if you want.

> Flugpost is built in public and changes every day. It is not in any app store yet.

- **Home** shows what is new since your last visit, with the same story from several outlets in one place. You choose which folders appear there.
- **Alerts** tell you at once when something matters, by words or by a question to an AI, up to a limit for each day.
- **Summaries** of a day, week, month or topic compare what the outlets say and link to every article.
- **AI you choose**: a free model, a program on your computer, the AI that some phones bring along or your own API key. It can replace clickbait titles, rewrite foreign articles and answer questions. Everything it writes is marked, and you can always go back to the original.
- **An assistant** that finds feeds, sorts them into folders, changes settings and asks before every change.
- **Edited articles** keep their older versions. You see what a website has changed since you read it, on all your devices.
- **Markdown**: bookmarks, notes and summaries become files in your Obsidian vault or go to any other program. A server is also a [network drive](docs/markdown.md#a-network-drive) with a file for every article.
- **More than websites**: 41 services to follow by name, from YouTube and Bluesky to Telegram channels, status pages and new CVE numbers. A `package.json`, SBOM or `requirements.txt` follows the releases of a whole project.
- **Emails, too**: connect a mailbox and choose which emails become a feed, by folder, sender and words in the subject. Flugpost only reads them, and [no AI gets them](docs/privacy.md#emails) until you allow it.
- **Connections** to 77 services: Notion, Slack, Matrix, Raindrop, Jira, Home Assistant, n8n, Zapier and [many more](docs/connectors.md).
- **21 plugins** that take one tap, such as news about the software from your SBOM, or who owns the outlet of an article. [Writing one](docs/plugins.md) takes a small file.
- **Sync** through Google Drive, Dropbox, OneDrive, Nextcloud, any other storage with WebDAV, a folder or your own server. Import and export with OPML.
- **Statistics** for you alone: what each feed sends, how much of it you open, and which feeds you could drop.
- **Eight themes** in light and dark, with sounds that can be turned off.

## Get it

| Where                   | How                                                                                                                                                                                        | Costs                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| Linux                   | [Download](https://github.com/Pyrax/Flugpost/releases) the .deb, .rpm or .AppImage                                                                                                         | nothing                   |
| Windows, 64-bit         | [Download](https://github.com/Pyrax/Flugpost/releases) the .exe, see [below](#windows)                                                                                                     | nothing                   |
| Mac, from macOS 14.4 on | [Download](https://github.com/Pyrax/Flugpost/releases) the .dmg, see [below](#mac)                                                                                                         | nothing                   |
| Android, 64-bit         | [Download](https://github.com/Pyrax/Flugpost/releases) the .apk and open it on the phone                                                                                                   | nothing                   |
| A browser               | [Open the page](https://pyrax.github.io/Flugpost/) and sync it with an app or a server of yours, see [the guide](docs/browser.md)                                                          | nothing                   |
| Your own server         | `docker compose up -d`, see [Self-hosting](docs/self-hosting.md)                                                                                                                           | your server               |
| Your Cloudflare account | [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Pyrax/Flugpost), see [the guide](docs/cloudflare.md) | nothing for a small group |

Windows and macOS warn about both apps, because signing them costs money every year. They do so again after each update:

- <a id="windows"></a>**Windows:** choose "More info" and "Run anyway".
- <a id="mac"></a>**Mac:** drag Flugpost into Applications and open it. When macOS refuses, open System Settings, Privacy & Security, scroll down and choose "Open Anyway".

## Read more

- [Sync](docs/sync.md): the same on all your devices, through a storage you already have
- [In the browser without a server](docs/browser.md): how it works, where the news come from and what it cannot do
- [Self-hosting](docs/self-hosting.md): Docker, Tailscale, email, all settings
- [Cloudflare](docs/cloudflare.md): Flugpost in your own account
- [Connections](docs/connectors.md): what can come in and where things can go
- [Markdown and other programs](docs/markdown.md): Obsidian, webhooks, the HTTP API and MCP
- [AI](docs/ai.md): what can be connected, what it costs and what leaves your device
- [Plugins and themes](docs/plugins.md)
- [JSON Schemas](docs/schemas.md) for exports, plugins, webhooks and the HTTP API
- [Privacy](docs/privacy.md)
- [Development](docs/development.md), [size and complexity](docs/quality.md) and [releasing](docs/releasing.md)

## License

The code is under the [MIT License](LICENSE). The photos have their own licenses: [themes](apps/web/src/themes/LICENSES.md), [demo](apps/web/src/client/demo/photos/LICENSES.md). The fonts are under the SIL Open Font License.
