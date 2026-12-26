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
- The free plan is enough for one person with about 250 busy feeds, or for three people with about 100 each. It allows [5 million rows read a day](https://developers.cloudflare.com/durable-objects/platform/pricing/), and most of them are read while somebody has Flugpost open. Above that, the server [rests until midnight UTC](#limits). From about 300 feeds on, Flugpost checks each of them a little less often.
- It also allows 100,000 rows written a day, and each article that arrives takes about a dozen. So the first day of 200 feeds with 40 articles each can use them up. Then it [rests](#limits) too, and the other feeds follow by themselves.
- For email, set `SMTP_URL` and `MAIL_FROM` as [secrets](https://developers.cloudflare.com/workers/configuration/secrets/), for example with `pnpm dlx wrangler secret put SMTP_URL`. For your own address, set `FLUGPOST_URL`, such as `https://news.example.org`.
- There is no disk, so Markdown files do not go into a folder. They are in the [network drive](markdown.md#a-network-drive), go to a [connected program](connectors.md) such as Notion or a webhook, or are fetched by a [script](markdown.md#a-script-that-fetches-files). On the free plan, a [copy](markdown.md#a-copy-on-the-computer) of more than about 1,000 bookmarks at once can use up all the rows of a day. Each later run goes through all bookmarks twice for every month, also when nothing is new, so let it run once or a few times a day.
- AI programs cannot run here. Use a service with an API key, such as Workers AI or a free model from OpenRouter.
- Only want to reach it yourself? Put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/) in front. The network drive only works if it lets `/dav` through, and maybe not even then on Windows, which asks at `/` first.

## Limits

The free plan allows [a certain amount for each day](https://developers.cloudflare.com/durable-objects/platform/pricing/): 100,000 requests, 5 million rows read, 100,000 rows written and 13,000 GB-s of running time. All of them count anew from midnight UTC. When one is reached, a line on Home says so, with the time in your own time zone when it goes on. Until then:

- What a browser has loaded before can still be read there. While only the limit for written rows is reached, the server often answers for a while longer. Then everything it has can be read.
- What someone marks as read, bookmarks or notes waits in the browser and goes to the server when it is back.
- Apps that sync with the server work as usual. They try it once an hour, and Settings, Sync says when it goes on.
- No new articles come, and nobody can sign in.

If that happens often:

- Give people [longer pauses between two visits](self-hosting.md#how-soon-new-articles-arrive) to their feeds, or leave feeds that nobody reads. Set aside, a feed is not visited at all.
- Add many feeds in portions, on several days.
- The [paid plan of Workers](https://developers.cloudflare.com/workers/platform/pricing/) starts at 5 dollars a month and has no limit for a day.
- Or run Flugpost on a [computer of your own](self-hosting.md). An export under Settings, Import and export takes everything of a person along.

Cloudflare also allows 1 GB for the database in the free plan. When it is full, reading goes on, and an administrator finds **Delete old read articles** on Home.
