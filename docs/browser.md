# In the browser without a server

The [page of this project](https://pyrax.github.io/Flugpost/) shows a demo with invented news, and it is also a Flugpost of your own: choose **Start in this browser**. There is no account and nothing to install. The page is only a set of files. Your feeds, bookmarks and notes stay in your browser, and nobody behind this project sees any of them.

It is best as one more device beside the app on your phone or computer, because [most websites only let an app read their news](#where-the-news-come-from).

## Set it up

1. In the app on your phone or computer, choose Dropbox under Settings, Sync.
2. Open the page in your browser, choose **Start in this browser** and then **Connect your storage**.
3. Choose Dropbox there as well. Dropbox shows a code, and you enter it in Flugpost.

Both only meet when they have the same [registration](sync.md#registration) with Dropbox, because each one has a folder of its own there. The page of this project has the one of its releases. If you built the app yourself or run a server with a registration of your own, [build the page as well](#on-an-address-of-your-own), with the same value.

Your feeds, folders, bookmarks, notes and settings are there after a few seconds. The news follow as soon as Flugpost on your phone or computer is open the next time, or when Android wakes it. From then on, both stay the same in both directions, see [Sync](sync.md).

Dropbox is the only one of the large storages that works here. Google and Microsoft only let a program sign in the way Flugpost does it. A storage with WebDAV works if it lets pages of other websites in, which Nextcloud and most others do not.

## Where the news come from

A browser asks each website whether a page of somebody else may read its feed. This is called CORS, and it protects you in many other places. Most websites never thought about their feeds there, so the browser refuses. No page can change that, and the service worker of a page has to keep to the same rule. An app may read every feed.

So there are two ways, and the page uses both by itself:

- **Straight from the website**, if it allows that. Many blogs do, and most large newspapers do not.
- **From your storage.** When the page syncs, it leaves a note there that a browser wants news. An app or a server of yours that syncs with the same storage sees it, and leaves its articles of the last seven days there, and the ten newest of every feed, however old they are. For very many feeds with long articles, it can be fewer than ten. While you have the page open, new ones come every few minutes, as long as that app is open or that server runs. Otherwise they come about once an hour. After two weeks without the page, the app stops and deletes the files.

Many feeds send only the beginning of an article. So the app also loads the rest from the website, for new articles that you have not read yet, and leaves it in your storage as well. The page then shows the whole article. Every app keeps a list of the texts that it has left there, with the time of each, and reads the lists of your other devices. So it only loads and sends what none of them has sent yet, or what a website has edited since, however many devices you have. The page reads the same lists and fetches only what it lacks. When you open an article whose rest is still missing, the app looks for it the next time it runs, and on the next days too if the website gives no answer. When a feed corrects an article, the app also loads its text once more. A phone only does all this on Wi-Fi. Without **Load whole articles by themselves** under Settings, Reading, only the feeds for which you chose whole articles are loaded that way.

You can also follow feeds that the page cannot read itself, from Discover or by the address of the feed. Your phone or computer gets them with the next sync and reads them from then on. Until then, the page says so instead of showing its articles. When a website lets no page in at all, the page cannot find its feed either, so add that one on your phone or computer.

An app that is closed reads nothing. Android wakes it from time to time, a computer does not, and on an iPhone it can be hours. [Your own server](self-hosting.md) reads all day long. It also brings the web app along and needs none of this.

On mobile data, your phone leaves news there only while you use the page, and never when you chose **Load news only on Wi-Fi**.

## What stays where

Everything is in a database among the private files that the browser keeps for this page. No other website can open them, only pages at the same address, `pyrax.github.io`. Those are all from the maintainer of this project. Settings, **This browser** says how much it is.

A browser can delete such files, so it is no place for your only copy. Sync, and your feeds, bookmarks, notes, summaries and settings come back from your storage. Keys, connections, plugins and chats with the assistant do not, as with [every device](sync.md#what-is-synced). Or use **Export everything** under Settings, Import and export from time to time. You can import that file again on the same page.

- **Chrome, Edge and Firefox** delete them only when the computer runs out of room. **Ask the browser to keep it** prevents that, too.
- **Safari** deletes them when you have not opened the page for some weeks. On an iPhone or an iPad, add the page to your Home Screen, and they stay.
- **A private window** forgets everything when you close it. In Firefox and Safari, the page does not start there at all.
- **Deleting the data of websites** in the settings of the browser deletes them as well.

To leave a computer that is not yours, choose **Delete everything here** under Settings, This browser. Your storage and your other devices keep what they have. If the page says that your data is not deleted yet, another tab still has it open. Close that tab. If you cannot open the page there any more, take the permission away on [the page of Dropbox](https://www.dropbox.com/account/connected_apps). That stops all your devices, and you connect the others again.

The page opens without a connection, too, about ten seconds after your first visit. Several tabs share the same data. When one of them has it and is asleep, the others say so, and go on once you have looked at that tab or closed it.

## What it cannot do

- **Nothing happens while the page is closed**: no news, no alerts and no summaries at a time of day. The apps and a server can do that.
- **No mailboxes**, and none of the programs on your computer such as Claude Code. A page may not reach them. A folder with [Markdown files](markdown.md) works in Chrome and Edge on a computer, while the page is open.
- **AI with a key of your own** works with every provider that lets pages in, such as OpenRouter, Google Gemini and Anthropic. The key stays in this browser.
- **Missing pictures and what you search for under Discover** only work for websites that let the page in. The same goes for whole articles that [no app of yours](#where-the-news-come-from) has left in your storage, for example because the website lets no program in.
- **Some connected services** do not let a page in either. Flugpost then says so.

## On an address of your own

The page is the folder that `pnpm --filter @flugpost/web demo:build` writes to `apps/web/dist-demo`. Every web server with HTTPS can bring it to you. The address matters: a browser keeps the files for one address, so nobody finds their data again after a move. And all pages at the same address could read them, so give it one that you share with nobody.

For Dropbox, set `DROPBOX_CLIENT_ID` when you build it, to the same value as in your apps. [Registration](sync.md#registration) says where it comes from.
