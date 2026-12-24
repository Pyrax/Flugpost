# Flugpost in your Cloudflare account

Everything runs in an account that belongs to you. The free plan is enough for a family or a small team, and nothing has to be updated or restarted.

1. Click the button in the [README](../README.md#get-it). Cloudflare asks for access to GitHub and copies the project into your own account.
2. Choose any word as `FLUGPOST_SETUP_CODE`.
3. Open the address you get and create the first account with that word.

From the command line it is the same:

```sh
pnpm install && pnpm build
pnpm run deploy
```

Without `FLUGPOST_SETUP_CODE`, the log of the worker shows a code (`pnpm dlx wrangler tail`).

## Good to know

- One [Durable Object](https://developers.cloudflare.com/durable-objects/) holds the database and checks the feeds every few minutes, also when nobody has the page open.
- For e-mail, set `SMTP_URL` and `MAIL_FROM` as [secrets](https://developers.cloudflare.com/workers/configuration/secrets/), for example with `pnpm dlx wrangler secret put SMTP_URL`. For your own address, set `FLUGPOST_URL`.
- There is no disk, so Markdown files go to a [connected program](connectors.md) such as Notion or a webhook, or are fetched by a [script](markdown.md#a-script-that-fetches-files), not into a folder.
- AI programs cannot run here. Use a service with an API key, such as Workers AI or a free model from OpenRouter.
- Only want to reach it yourself? Put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/) in front.
