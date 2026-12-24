# Privacy

Flugpost is a program that runs on your own device or on a server of your own. There is no Flugpost company, no account with us and no server of ours, so nobody behind this project receives anything about you. The apps contain no analytics, no advertising and no crash reports.

## What stays with you

Your feeds, folders, rules, settings, bookmarks, notes, summaries and what you have read are in one database on your device or your server. The statistics in the app are made from it and shown only to you. Keys for AI and other services are in the same database and are never synced.

## Who your device talks to

- **The websites you follow** and those you search under Discover. They see your IP address, as with any browser.
- **Services you connect yourself**, such as an AI, a notes app or a chat. They get what you send them, and nothing before you connect them. [AI](ai.md) lists what goes to a model.
- **Plugins you install** reach only the websites they name, and you see those before installing.
- **The place where you sync**, if you choose one.

## Google Drive, Dropbox and OneDrive

If you sync through one of these, Flugpost asks for one permission: a folder of its own. It cannot see, change or delete any other file in your storage.

- **What is stored there:** one file for each of your devices, with your feeds, folders, rules, settings, bookmarks with their text, notes, summaries, texts an AI wrote for you and what you have read. Never a password or a key of a service.
- **What it is used for:** only to keep your own devices the same. It is not passed on, sold, used for advertising or used to train an AI, and no person reads it.
- **How it gets there:** straight from your device to the storage over HTTPS. The files are not encrypted beyond that, so the provider could read them, as with any other file you keep there.
- **The sign-in:** you sign in on the page of the provider. Flugpost never sees your password. It keeps a token on your device, which opens only this folder.
- **How to stop:** Settings, Sync, “Stop syncing” deletes the token from the device. To delete the files as well, remove Flugpost in the settings of your [Google Drive](https://drive.google.com/drive/settings) (Manage apps) or delete the folder `Apps/Flugpost` in Dropbox or OneDrive. You can also take the permission away on the page of [Google](https://myaccount.google.com/connections), [Dropbox](https://www.dropbox.com/account/connected_apps) or [Microsoft](https://account.live.com/consent/Manage).

## Someone else's server

If you use Flugpost on a server that another person runs, such as your company, that person can read its database.

## Questions

Open an [issue on GitHub](https://github.com/Pyrax/Flugpost/issues).
