# Sync

Your devices stay the same without a server of ours. Choose a place that all of them reach, under Settings, Sync, and choose the same one on every device. In the browser on your own server, it is under Settings, Devices and account. Flugpost also runs [in a browser without a server](browser.md), and syncs like any other device there.

| Place                                    | Good to know                                                                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Google Drive                             | Flugpost shows a code, and you enter it on a page of Google. The files are in a hidden folder that only Flugpost can open.                                         |
| Dropbox                                  | Dropbox shows a code, and you enter it in Flugpost. The files are in `Apps/Flugpost`.                                                                              |
| OneDrive                                 | Works like Google Drive. The files are in `Apps/Flugpost`.                                                                                                         |
| Nextcloud, pCloud, MagentaCLOUD and more | Every storage with WebDAV works, also a hard drive at home. For the known ones, a name and a password are enough. Nextcloud also needs the address of its website. |
| A folder                                 | Only in the desktop app. Another program carries the folder to your other computers, such as Syncthing.                                                            |
| A Flugpost server                        | [Your own](self-hosting.md), also used in the browser. There, **Connect a phone** shows a code for the camera and an address to paste.                             |

## What is synced

Feeds, folders, alerts, filters, settings, bookmarks, notes, summaries, texts an AI wrote, where you chose the original title instead of theirs, what you have read, and the versions of articles that a website edited. Of plugins and of themes that you added, only the list: each device [offers what it lacks](plugins.md#on-your-other-devices) and installs nothing by itself. Never keys, passwords, the code and settings of plugins, chats with the assistant or [emails](privacy.md#emails). Each phone decides for itself whether it loads news only on Wi-Fi. [Privacy](privacy.md) says who can read it.

Theme, brightness, text size and justified text are among the settings, so all devices look the same. For another look on your phone than on your computer, switch on **Use this look only on this device** on one of them, under Settings, Appearance. What you choose there from then on stays there, and the other devices keep theirs. When you switch it off, the device gets their look back. On a server, this is for one browser, until you sign out there.

What you have read goes to other devices for four months, and what an AI wrote for two weeks, or with its article for as long as that is a bookmark or has a note. A device that has it keeps it, but one that joins later does not get what is older. The same goes for summaries of more than four months ago, when the place is a server. In a storage or a folder, all of them are there. **Export everything**, under Settings, Import and export, has everything in one file, and a [JSON Schema](schemas.md) says what is in it.

The versions of an edited article go to your other devices when you have opened it, bookmarked it or written a note about it. Each device keeps those of the other articles for itself, or the files would be sent all day long.

Every device keeps files of its own and reads those of the others. So no device ever writes over another, and the order in which they sync does not matter. When the same thing was changed on two devices, the latest change wins. Only of a note, nothing gets lost: when two devices changed it before they knew of each other, it holds both texts, the earlier one first, until you edit it. A device syncs about every five minutes while Flugpost is open, and Android wakes it from time to time. A device also syncs as soon as it is back online, and alerts ring after that. So an alert that was changed on another device meanwhile counts as it is now.

`flugpost-….json` holds everything but the bookmarks and often has one or two megabytes. It is written again once a day, when anything in it is different. `flugpost-…new.json` holds what changed since, and usually has a few kilobytes. `flugpost-…b202612.json` holds the bookmarks and the articles with a note that appeared in December 2026, with their whole text and what an AI wrote about them. When that month is more than four months ago, it also holds its summaries. There is one for each month, and it is only written again when one of them comes or goes, a device loads its whole text, or an AI writes about it. All have the same form, and you can open them in any editor.

`flugpost.lock` is only there when more than one device has an AI, and says whose turn it is, see below. There is nothing about you in it, only the invented name of a device.

`flugpost-….reader`, `flugpost-….news`, `flugpost-….start`, `flugpost-….texts` and `flugpost-….index` are only there when you use Flugpost [in a browser without a server](browser.md#where-the-news-come-from). The name of the first says when that was last, and there is nothing about you in it. The others hold articles, because the browser may not read most websites itself: `.news` those that came in the last seven days, and `.start` the ten newest of every feed. The latter are written once a week. Both say which of the articles count as read on that device. One app or server at a time leaves them there, and another one takes over when it says nothing for three hours, or for a quarter of an hour while you use the browser.

`.texts` holds the whole articles of feeds that send only a teaser, and `.index` lists what is in the file beside it: the id of each article, when its text was loaded, its number of words, and a print that changes with the text. All your devices leave such files. Together, those of one device are its index. Every device reads the index of each other one, a few kilobytes, and joins them in its own database. So it knows what is already there and what is missing or has changed since, and sends only that. There is no index that all of them share, because two devices could write it at the same moment. A text of 700 words takes about two kilobytes. Your devices together leave about a million words there, those of the newest articles, and some older ones until a file is written anew. When the storage is full, these texts go first, those of all devices.

All these files are packed, and are often some megabytes together, usually less than 100 files. Two weeks after you last used the browser, all of them are deleted. Emails are never in them. Older versions of Flugpost leave no news.

When a storage refuses the large file or one of a month, for example because it is full, the device tries again after 10 minutes, then after 20 and so on, at most a day later. What is new still goes there every five minutes. **Sync now** tries at once.

A server on the free plan of Cloudflare can reach [the limit of a day](cloudflare.md#limits). Its devices then try again once an hour, and lose nothing.

When a storage or a server does not accept the password or the key, the device tries it only once a day, or the account could get locked. In a strange network, another device or a firewall may have said no in its place. So Flugpost also looks every five minutes who answers at the address, without the password. When that is one that has not said no in the last day, such as the storage at home, it syncs at once.

With a server, devices exchange everything once a day, and in between only what changed in the last two days and the other side has not seen yet. Of the bookmarks, both first say which texts they have, and only the others are sent, a few megabytes at a time. So something that a device did while it was offline for longer can take a day to reach the others. When a device loads the whole text of an article, that counts as a change of today, however old the bookmark or the edit is. A server with several accounts leaves such a text out for an article that one of its feeds brought, because the others would read it as well. Texts from the time when it had only one account stay. When Flugpost itself loads the texts of all your bookmarks, for a folder with Markdown files or another app, they go along with the next exchange of everything.

When an older [backup](self-hosting.md#backup-and-updates) of the server was put back, each device notices it with its next sync and sends everything again, once. So what the devices know is there again within minutes, and what was deleted since stays deleted. For that, the server names each exchange and keeps the last 300 names. A device whose last one is missing there knows that the server is an older one. A restart, an update or another clock changes nothing about them.

A storage or a folder needs no such names. Each device compares its own files there with what it wrote last, and writes them again when they are older.

Deleted the files by accident? Every device writes its files again the next time.

The files of a device that you no longer use are gone after about two months. The others know everything in them by then, and delete them when they have not changed for 60 days. So a phone that you sold leaves nothing behind, and neither does a browser that forgets everything. When the device comes back after all, it writes its files again. For that, one of the others needs this version of Flugpost.

To tidy up sooner, delete all files of Flugpost in the storage, and every device writes its own again. The hidden folder of Google Drive is emptied in its settings, under “Manage apps”.

## Several devices with an AI

What an AI writes by itself, it writes for all your devices: titles, short summaries and the summaries at a time of day. So that you do not pay for it on each of them, only one device does it at a time. Before it begins, it asks for its turn at the place where you sync and takes over what the others have written. When it is done, it sends them the rest. The others look again a few minutes later and have little or nothing left to do. So a new title can come a few minutes later.

- **Nothing waits for good.** The turn of a device that is switched off or loses its network ends after five minutes. When the place cannot be reached, every device works for itself. The clocks of the devices do not matter.
- **What you ask for never waits**, such as a chat, an article to rewrite or a summary.
- **Alerts do not wait either.** Each device tells you of its own ones, so when an alert has a question for the AI, each device with an AI asks it.
- With an AI on only one device, there is nothing to wait for and nothing is asked. Otherwise a device asks at most every two minutes. A device counts for two days after the others last heard of it.
- All devices and the server need a version of Flugpost that knows this. The others work for themselves, as before.
- In a folder, two devices can still do the same work when the other program takes longer than a quarter of a minute to carry a file.

## Registration

Google, Dropbox and Microsoft only let in apps that somebody registered with them. The [releases](https://github.com/Pyrax/Flugpost/releases) of this project are so far only registered with Dropbox. If you build Flugpost yourself or run a server, register it once, set the values as environment variables and build the app or start the server again. Until then, the settings say which storages are missing. Nextcloud and all others with WebDAV work without it.

Devices only meet when they use the same registration, because each one has a folder of its own. So if your server has its own, connect the apps of a release to the server itself.

**Google Drive**: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`

1. [Create a project](https://console.cloud.google.com/projectcreate) and [turn on the Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
2. [Set up the sign-in](https://console.cloud.google.com/auth/overview) for “External” users.
3. [Create a client](https://console.cloud.google.com/auth/clients/create) of the type “TVs and Limited Input devices”.
4. Under [Branding](https://console.cloud.google.com/auth/branding), enter a homepage and a page about privacy. Both have to be at a web address of your own, and Google does not take github.com.
5. Publish it under [Audience](https://console.cloud.google.com/auth/audience). As long as it is in testing, only the people you name there can sign in, and they have to do it again every seven days.

The secret of such a client ends up inside of the app, where anyone can find it. It opens nothing on its own: every person still has to say yes on the page of Google. Do not put it into the repository anyway.

**Dropbox**: `DROPBOX_CLIENT_ID`

1. [Create an app](https://www.dropbox.com/developers/console/apps/create) with “Scoped access” and “App folder”.
2. Under Permissions, choose `files.metadata.read`, `files.content.read` and `files.content.write`, and save them there.
3. Under Settings, “Allow public clients” has to be on. The value is the “App key”. The secret is not needed.
4. Click “Enable additional users” there. Until then, only your own account can connect. When 50 people have done so, you have two weeks to apply for production on the same page, or nobody else can connect.

**OneDrive**: `MICROSOFT_CLIENT_ID`

1. [Register an app](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade) for accounts in any directory and personal accounts. This takes a Microsoft account with a directory, such as the one of a company or of Azure.
2. Under Authentication, allow public client flows.
3. Under API permissions, add the delegated Microsoft Graph permission `Files.ReadWrite.AppFolder`.
