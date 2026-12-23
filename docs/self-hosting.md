# Self-hosting

You need a computer that is always on, with Docker or Node 22.13 or newer. Flugpost keeps everything in one SQLite file and is content with 150 MB of memory.

## With Docker

```sh
git clone https://github.com/Pyrax/Flugpost.git
cd Flugpost
docker compose up -d
docker compose logs flugpost
```

The log shows a link with a setup code. Open it to create the first account. The code makes sure that nobody else can take over a new server.

Add more people under Settings, People and groups. Each of them gets a link to choose a password. Groups can have feeds assigned, which their members see at once.

## Without Docker

```sh
pnpm install
pnpm build
pnpm start
```

## Reach it from everywhere

**With Tailscale.** Only your own devices can reach Flugpost, with HTTPS and without an open port. Create an [auth key](https://login.tailscale.com/admin/settings/keys), then:

```sh
TS_AUTHKEY=tskey-auth-... docker compose --profile tailscale up -d
```

**With a domain.** Put a proxy such as Caddy in front, which takes care of HTTPS:

```
news.example.org {
  reverse_proxy localhost:4400
}
```

Then set `FLUGPOST_URL=https://news.example.org` and `FLUGPOST_TRUST_PROXY=yes`. Browsers only allow push notifications and installing the web app over HTTPS.

## Settings

All of them are optional environment variables.

| Name                                       | What it does                                                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `FLUGPOST_URL`                             | The address people open. Used for links in e-mails.                                                              |
| `FLUGPOST_SETUP_CODE`                      | The code for the first account. Without it, a new one is shown in the log.                                       |
| `FLUGPOST_TRUST_PROXY`                     | `yes` when a proxy is in front. The limit for wrong passwords then counts the visitor and not the proxy.         |
| `FLUGPOST_DATA`                            | The folder of the database. `/data` in Docker, `data` otherwise.                                                 |
| `FLUGPOST_FOLDER`                          | A folder on the server for [Markdown files](markdown.md). Members write into `people/<name>` below it.           |
| `FLUGPOST_PROGRAMS`                        | AI programs that the server may start, such as `claude-code,codex`. See [AI](ai.md).                             |
| `FLUGPOST_ALLOW_PRIVATE_NETWORK`           | `yes` allows feeds from your own network. Otherwise members cannot use the server to look around in it.          |
| `SMTP_URL`, `MAIL_FROM`                    | Notifications by e-mail, for example `smtps://name:password@mail.example.org` and `Flugpost <news@example.org>`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Sync through Google Drive, with a [client of your own](https://console.cloud.google.com/auth/clients).           |
| `HOST`, `PORT`                             | Where the server listens. `0.0.0.0` and `4400` by default. On `127.0.0.1` no setup code is needed.               |

## Backup and updates

Everything is in the volume `flugpost`, or in `FLUGPOST_DATA`. For a backup while the server runs, let SQLite copy the file:

```sh
sqlite3 data/flugpost.db ".backup flugpost-backup.db"
```

Each person can also export everything of theirs under Settings, Import and export.

```sh
git pull && docker compose up -d --build
```

## Security

- Passwords are stored as salted PBKDF2 hashes. After several wrong ones, the visitor has to wait.
- Feeds and links cannot reach your private network, not even through a redirect.
- Articles are cleaned: no scripts, no frames, no forms. Pictures are loaded from the outlets, without telling them where you read.
- Keys for scripts and MCP clients can read and change what their owner can, but not accounts, groups or passwords.
- AI keys are never synced and never leave the server.
