# Flugpost in your Cloudflare account

Everything runs in an account that belongs to you. The [free plan](#good-to-know) is enough for a family, and there is no server to look after.

1. Click the button in the [README](../README.md#get-it). Cloudflare asks for access to GitHub and copies the project into your own account.
2. Choose any word as `FLUGPOST_SETUP_CODE`.
3. Open the address you get and create the first account with that word.

From the command line it is the same:

```sh
npm install --global pnpm@12
pnpm install && pnpm build
pnpm run deploy
```

Without `FLUGPOST_SETUP_CODE`, the log of the worker shows a code (`pnpm dlx wrangler tail`).

## Updates and backups

Cloudflare builds a new version whenever your copy on GitHub changes. To update, bring the newest Flugpost into it:

```sh
git clone https://github.com/YOUR-NAME/Flugpost.git && cd Flugpost
git pull https://github.com/Pyrax/Flugpost.git main && git push
```

Each person can save everything of theirs under Settings, Import and export. That file also works on another server or in the apps. Cloudflare itself keeps the last 30 days of the database ([point in time recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#pitr-point-in-time-recovery-api)). After going back to one of them, the apps that sync with it bring back what they know.

## Good to know

- One [Durable Object](https://developers.cloudflare.com/durable-objects/) holds the database and checks the feeds, also when nobody has the page open. How soon new articles are there is explained under [Self-hosting](self-hosting.md#how-soon-new-articles-arrive).
- The free plan is enough for one person with about 250 busy feeds, or for three people with about 100 each. It allows [5 million rows read a day](https://developers.cloudflare.com/durable-objects/platform/pricing/), and most of them are read while somebody has Flugpost open. Above that, nobody reaches the server until midnight UTC. From about 300 feeds on, Flugpost checks each of them a little less often.
- It also allows 100,000 rows written a day, and each article that arrives takes about a dozen. So the first day of 200 feeds with 40 articles each can use them up. Reading goes on then, but signing in and new articles wait until midnight UTC, and the other feeds follow by themselves.
- For email, set `SMTP_URL` and `MAIL_FROM` as [secrets](https://developers.cloudflare.com/workers/configuration/secrets/), for example with `pnpm dlx wrangler secret put SMTP_URL`. For your own address, set `FLUGPOST_URL`.
- There is no disk, so Markdown files go to a [connected program](connectors.md) such as Notion or a webhook, or are fetched by a [script](markdown.md#a-script-that-fetches-files), not into a folder.
- AI programs cannot run here. Use a service with an API key, such as Workers AI or a free model from OpenRouter.
- Only want to reach it yourself? Put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/) in front.
