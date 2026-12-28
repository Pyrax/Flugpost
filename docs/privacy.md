# Privacy

Flugpost is a program that runs on your own device or on a server of your own. There is no Flugpost company, no account with us and no server of ours, so nobody behind this project receives anything about you. The apps contain no analytics, no advertising and no crash reports, with one exception for the AI of Android phones, see below.

## What stays with you

Your feeds, folders, alerts, filters, settings, bookmarks, notes, summaries, what you have read and older versions of articles that a website edited are in one database on your device or your server. If you use Flugpost [in a browser without a server](browser.md), the database is among the files that this browser keeps for the page. The statistics in the app are made from it and shown only to you. Keys for AI and other services and the passwords of mailboxes are in the same database and are never synced.

## Who your device talks to

- **The websites you follow**, those that their articles lead to, and those you search under Discover. Flugpost loads pictures, missing teasers and whole articles from there. They see your IP address, as with any browser. While you use Flugpost [in a browser without a server](browser.md#where-the-news-come-from), your apps also load whole articles that you have not opened.
- **GitHub**, if you use the [page of this project](browser.md) in a browser. It only sends the files of the app, and sees your IP address then. Your feeds, news and notes never go there.
- **Services that pass on news for some websites**, if you use a server with a public address. They are called hubs, and Google runs the one for YouTube. A hub learns the address of your server and which of its feeds the server follows, but not who reads them.
- **GitHub**, once the app for Linux or a phone shows a theme whose pictures it does not bring along, such as Globe or Altitude. Settings, Appearance says which ones these are. The app downloads the pictures from the website of this project, which GitHub hosts, and GitHub sees your IP address. It keeps them, so this happens once and again only when an update has other pictures. In a browser, all of them come from your server.
- **Your mail provider**, if you connect a mailbox. To find a server it does not know yet, Flugpost asks the domain of your address and the public list of Thunderbird about that domain, never about the part before the @.
- **Services you connect yourself**, such as an AI, a notes app or a chat. They get what you send them, and nothing before you connect them. [AI](ai.md) lists what goes to a model.
- **Google, on an Android phone, once you open Settings, AI**, and after that whenever you use the app while Gemini Nano is switched on. The AI runs on the phone and your articles stay there, but the part from Google that Flugpost needs for it [reports figures about its speed and use](https://developers.google.com/ml-kit/terms) to Google. It never starts on a phone without AICore, the part of Android that Gemini Nano lives in.
- **A push service**, if you let your server send messages to a browser or to the Android app, see [below](#messages-from-your-server).
- **Google or Microsoft, when Chrome or Edge reads aloud** and your computer has no voice for that language. The browser then sends them the text. Otherwise the voice is the one of your system.
- **Plugins you install** reach only the websites they name, and you see those before installing.
- **The place where you sync**, if you choose one.

## Emails

Emails that you [read as feeds](connectors.md#emails) are more private than news, so stricter rules hold for them until you change them for a feed.

- **Your mailbox stays as it is.** Flugpost opens it read-only, over an encrypted connection, and marks nothing as read.
- **Only what you chose is kept.** To show who wrote and which emails fit, Flugpost reads the senders and subjects of the newest emails in a folder. Only the emails that fit are loaded and stored.
- **No AI, plugin, script or connected service gets them.** Summaries and the briefing on Home leave them out. “Allow AI and connected services” in the settings of a feed changes that for all of its emails. Sending a single email somewhere yourself always works.
- **Pictures from the web wait.** A sender learns from such a picture that you opened the email, when and from where. Invisible ones for only this purpose are removed. The others load after a tap, or always if you choose so for a feed. Pictures that came inside of an email show at once, because they tell the sender nothing.
- **Nothing is synced or exported:** not the password, not the choice, not the emails, their bookmarks and notes. They stay on the device where you connected the mailbox. So does an alert or a filter that is only for emails. One that is also for other feeds goes to your other devices without the emails.
- **Messages about news** on your own device name the title as with any article. Messages to connected services only say that there is a private email.

“Disconnect” under Settings, Connections forgets the password and deletes the emails here, except for those with a bookmark or note.

## Messages from your server

If you let your server tell a browser or the Android app about news while Flugpost is closed there, a push service passes these messages on. For a browser, its maker runs that service, such as Google for Chrome and Mozilla for Firefox. For the Android app, it is the server of an app such as ntfy if there is one on the phone, and otherwise Google.

- **It cannot read them.** Your server encrypts each message for this one browser or phone, as the [standard](https://www.rfc-editor.org/rfc/rfc8291) for push asks. So it learns no title, no website and no summary.
- **It sees** which phone or browser gets a message, when, how large it is and whether it is urgent, which alerts are. It also sees the IP addresses of your server and of the phone or browser, the address in `FLUGPOST_URL` and a public key that is the same for everything your server sends. On a phone, it sees that the messages are for Flugpost, and when the app starts. Google may also know whose phone it is.
- **Private emails stay out** of what goes to the phone, so your server sends no alert about them there. A browser gets these alerts, encrypted like all others.
- **To stop**, switch it off on the phone or in the browser. If your server cannot be reached at that moment, it forgets a phone after two weeks at the latest. A browser shows an error then, so try it again later.
- **If a phone is lost**, sign it out on your server under Settings, Devices and account. The server then sends nothing more to the app there, but what is already on its way can still arrive for a day. A browser gets messages until someone switches them off in it.

Without a server, or while this is off, none of it happens.

## Google Drive, Dropbox and OneDrive

If you sync through one of these, Flugpost asks for one permission: a folder of its own. It cannot see, change or delete any other file in your storage.

- **What is stored there:** some files for each of your devices, see [Sync](sync.md#what-is-synced), with your feeds, folders, alerts, filters, settings, bookmarks with their text, notes, summaries, texts an AI wrote for you, which articles you read, when and for how long, where you chose the original title, and the versions of those that a website edited. Also the names of your plugins and the addresses they came from. Never a password or a key of a service. The address of a private feed or plugin can have a key in it, and then that is in the file as well. While you use Flugpost [in a browser without a server](browser.md#where-the-news-come-from), also the articles that came in the last seven days, many of them with their whole text, and the newest ones of every feed, except for emails.
- **What it is used for:** only to keep your own devices the same. It is not passed on, sold, used for advertising or used to train an AI, and no person reads it.
- **How it gets there:** straight from your device to the storage over HTTPS, or from your server if you connected the storage there. The files are not encrypted beyond that, so the provider could read them, as with any other file you keep there.
- **The sign-in:** you sign in on the page of the provider. Flugpost never sees your password. It keeps a token on your device or server, which opens only this folder.
- **How to stop:** “Stop syncing” in the settings deletes the token from that device. Do this on every device before you delete the files, because a device that still syncs writes its file again. Then remove Flugpost in the settings of your [Google Drive](https://drive.google.com/drive/settings) (Manage apps) or delete the folder `Apps/Flugpost` in Dropbox or OneDrive. To stop all devices at once, take the permission away on the page of [Google](https://myaccount.google.com/connections), [Dropbox](https://www.dropbox.com/account/connected_apps) or [Microsoft](https://account.live.com/consent/Manage).

## Someone else's server

If you use Flugpost on a server that another person runs, such as your company, that person can read its database, also the password of a mailbox you connect there and the emails you follow. If you connect a cloud storage there, they could also open the folder of Flugpost in it.

## Questions

Open an [issue on GitHub](https://github.com/Pyrax/Flugpost/issues).
