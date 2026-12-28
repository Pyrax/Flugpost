# Self-hosting

You need a computer that is always on, with a 64-bit system and Docker or Node 22.19 or newer. Flugpost keeps everything in one SQLite file and is content with 150 MB of memory.

## With Docker

```sh
git clone https://github.com/Pyrax/Flugpost.git
cd Flugpost
docker compose up -d
docker compose logs flugpost
```

The log shows a link with a setup code. Open it on the same computer to create the first account. The code makes sure that nobody else can take over a new server.

At first, only this computer can open Flugpost. If it has no screen, or if your home network may use Flugpost, write `BIND=0.0.0.0` into a file named `.env` next to `compose.yaml`, run `docker compose up -d` again and put the address of the server in the place of `localhost`. [HTTPS](#reach-it-from-everywhere) is better, also at home.

Add more people under Settings, People and groups. Each of them gets a link to choose a password. Groups can have feeds assigned, which their members see at once.

## Without Docker

```sh
npm install --global pnpm@12     # once, also when an older pnpm or Corepack is there and fails
pnpm install
pnpm build
pnpm start
```

## Reach it from everywhere

**With Tailscale.** Only your own devices can reach Flugpost, with HTTPS and without an open port. Create an [auth key](https://login.tailscale.com/admin/settings/keys), then:

```sh
TS_AUTHKEY=tskey-auth-... docker compose --profile tailscale up -d
```

Then set `FLUGPOST_URL` to the address it got, such as `https://flugpost.tail1234.ts.net`, and `FLUGPOST_TRUST_PROXY=yes` ([where](#settings)).

**With a domain.** Put a proxy such as Caddy in front, which takes care of HTTPS:

```
news.example.org {
  reverse_proxy localhost:4400
}
```

Then set `FLUGPOST_URL=https://news.example.org` and `FLUGPOST_TRUST_PROXY=yes` ([where](#settings)). Browsers only allow push notifications and installing the web app over HTTPS.

## How soon new articles arrive

Flugpost learns from the last articles of each feed how often and at what time of day something new comes. It checks busy feeds every five minutes, or every 15 when a website sends the whole file each time, and quiet ones less often, mostly at their usual time. A website that wants to be asked less often gets its wish, up to an hour where it can answer in a few bytes that nothing is new. Settings, Reading, “Check feeds” sets a longer pause for all feeds.

Some websites tell Flugpost about a new article within moments ([WebSub](https://www.w3.org/TR/websub/)): YouTube, Medium, Vimeo and many blogs. That needs a server that the internet can reach, with its address in `FLUGPOST_URL`. On Cloudflare it works by itself and takes up to a minute. With Tailscale, or Cloudflare Access in front, it does not work. Such a message only makes Flugpost look at the feed, and only if it is signed.

### On your phone

The Android app looks for news about every 30 minutes while it is closed. If it [syncs with your server](sync.md), the server can send it alerts at once, and summaries soon after they are written. That is off until you turn on “Alerts and summaries from” your server under Settings, Notifications and alerts on the phone. Quiet hours hold them back as always.

Android lets no app wait for messages all the time, so a push service passes them on:

- **An app such as [ntfy](https://docs.ntfy.sh/)**, if you have one. Install it before you turn this on. Flugpost finds it through [UnifiedPush](https://unifiedpush.org/users/distributors/), and Android asks when there are several. A server of your own for it needs an address with `https://`. If it is in your own network, allow it with `FLUGPOST_ALLOW_PRIVATE_NETWORK`.
- **Google** otherwise, on phones with Google Play. You need no account with Firebase, and the app has no closed code of Google for it.

The phone still looks for news itself, and tells you about whatever it finds first, such as articles of websites that refuse servers. It also still counts the new articles, for messages such as “3 new articles”. What you have already seen or read in the browser is not sent. The server and the phone each count the alerts of a day, so when they find different articles, more can come than you chose.

What these services can see is written under [Privacy](privacy.md#messages-from-your-server).

## Settings

All of them are optional environment variables. With Docker, write them into a file named `.env` next to `compose.yaml`, which updates never touch, and run `docker compose up -d` again:

```sh
FLUGPOST_URL=https://news.example.org
FLUGPOST_TRUST_PROXY=yes
```

A folder for Markdown also has to be visible inside of the container. Set `FLUGPOST_FOLDER=/vault` in `.env` and write this into `compose.override.yaml`:

```yaml
services:
  flugpost:
    volumes:
      - ./vault:/vault
```

The folder has to belong to the user of the container: `mkdir -p vault && sudo chown 1000 vault`.

| Name                                                                                   | What it does                                                                                                                                            |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FLUGPOST_URL`                                                                         | The address people open. Used for links in emails and invitations, and by websites that tell the server about new articles.                             |
| `FLUGPOST_SETUP_CODE`                                                                  | The code for the first account. Without it, a new one is shown in the log.                                                                              |
| `FLUGPOST_TRUST_PROXY`                                                                 | `yes` when a proxy is in front. The limit for wrong passwords then counts the visitor and not the proxy.                                                |
| `FLUGPOST_DATA`                                                                        | The folder of the database. `/data` in Docker, `apps/server/data` otherwise.                                                                            |
| `FLUGPOST_FOLDER`                                                                      | A folder on the server for [Markdown files](markdown.md). Members write into `people/<name>` below it.                                                  |
| `FLUGPOST_PROGRAMS`                                                                    | AI programs that the server may start, such as `claude-code,codex`. See [AI](ai.md).                                                                    |
| `FLUGPOST_ALLOW_PRIVATE_NETWORK`                                                       | The hosts in your own network that everyone may use, such as `ollama:11434, dtrack.lan`. `yes` opens all of it, and then members can look around in it. |
| `SMTP_URL`, `MAIL_FROM`                                                                | Notifications by email, for example `smtps://name:password@mail.example.org` and `Flugpost <news@example.org>`.                                         |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `DROPBOX_CLIENT_ID`, `MICROSOFT_CLIENT_ID` | Accounts on this server can also sync through Google Drive, Dropbox or OneDrive, see [Sync](sync.md#registration).                                      |
| `BIND`, `PORT`                                                                         | Docker: where the computer opens Flugpost. `127.0.0.1` and `4400` by default. `0.0.0.0` opens it to your home network.                                  |
| `HOST`, `PORT`                                                                         | Without Docker: where the server listens. `0.0.0.0` and `4400` by default. On `127.0.0.1` no setup code is needed.                                      |

## Backup and updates

Everything is in one database, `flugpost.db`, in the volume `flugpost` or in `FLUGPOST_DATA`. While the server runs, its latest changes are in `flugpost.db-wal`, so do not copy the file yourself. This makes a complete backup at any time:

```sh
# With Docker
docker compose exec flugpost node server/server.js backup /data/backup.db
docker compose cp flugpost:/data/backup.db . && docker compose exec flugpost rm /data/backup.db

# Without Docker
node apps/server/dist/server.js backup backup.db
```

The file contains the keys of connected services and the passwords of mailboxes, so keep it as safe as a password. To restore it, stop the server first:

```sh
# With Docker
docker compose stop flugpost
docker compose run --rm --no-deps --user root -v ./backup.db:/backup.db:ro flugpost node server/server.js restore /backup.db
docker compose up -d

# Without Docker
node apps/server/dist/server.js restore backup.db
```

The backup is checked before anything changes, and the database from before stays next to it as `flugpost.db.old`.

Apps that sync with the server notice this by themselves and bring back what they had sent or received since the backup. What only the server knew is gone. A device that was connected after the backup has to connect again.

When the database is damaged, the server does not start and says so in its log. Bring back the last backup in the same way. When the disk is full, everybody can go on reading, and a line on Home says that nothing new is kept. As soon as there is room, it goes on by itself.

Each person can also export everything of theirs under Settings, Import and export.

An update:

```sh
git pull && docker compose up -d --build                   # with Docker
git pull && pnpm install && pnpm build && pnpm start       # without
```

GitHub builds an image for every [release](https://github.com/Pyrax/Flugpost/releases). To take that one instead of building it yourself, write this into `compose.override.yaml`. An update is then `docker compose pull && docker compose up -d`.

```yaml
services:
  flugpost:
    image: ghcr.io/pyrax/flugpost:alpha
    build: !reset null
```

## Locked out

An administrator who forgot the password gets a link for a new one on the server. Other people get it from their administrator.

```sh
docker compose exec flugpost node server/server.js reset NAME
```

On Cloudflare, set the secret `FLUGPOST_RESET` to the name, open the page once, read the link in the log and delete the secret.

## Security

- Passwords are stored as salted PBKDF2 hashes. After several wrong ones, the visitor has to wait. The log names their address, for tools such as fail2ban.
- Feeds and links cannot reach your private network, not even through a redirect.
- Articles are cleaned: no scripts, no frames, no forms. Pictures come from the outlets directly. An outlet sees your IP address and when you looked, but not which page you were on. When a feed sends only a teaser, the server loads the rest from the website when you open the article. When “Load whole articles by themselves” is switched off under Settings, Reading, it waits until you ask for it.
- Keys for scripts and MCP clients can read and change what their owner can, but not accounts, groups or passwords.
- Keys of AI and other services are never synced and never leave the server. The same holds for passwords of mailboxes, which go to their mail server only. They are not encrypted in the database, because the server has to use them.
- Mail servers in your private network are out of reach, unless `FLUGPOST_ALLOW_PRIVATE_NETWORK` names them.
- Sync installs no plugin. Each device and each account has its own, and offers those of the other devices of the same person.
- When you remove a person, their account goes at once. The Markdown files they saved in `people/<name>` stay until you delete the folder.
