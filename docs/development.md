# Development

You need Node 22.19 or newer and pnpm 12. Newer versions of pnpm 10 and of Corepack fetch it by themselves, older ones fail or change `pnpm-lock.yaml`.

```sh
npm install --global pnpm@12     # once
pnpm install
pnpm demo     # the web app without a server, with invented news or your own
pnpm dev      # the web app with a real server
```

| Command              | What it does                                                                    |
| -------------------- | ------------------------------------------------------------------------------- |
| `pnpm check`         | Format, lint, complexity, unused and copied code, `pnpm fix` repairs the format |
| `pnpm types`         | Types of all packages                                                           |
| `pnpm test`          | Tests of the engine, the server and the themes, about three seconds             |
| `pnpm e2e`           | A few flows in Chrome through the demo, about two minutes                       |
| `pnpm measure`       | Size of the web app, see [Size and complexity](quality.md)                      |
| `pnpm check:catalog` | Visits the feeds under Discover                                                 |

## How it is built

```
packages/core     the engine: feeds, search, alerts and filters, summaries, AI, sync, Markdown
packages/app      the logic of the screens: data, language, lists, reading aloud
packages/themes   colors, sounds and pictures of the themes
apps/web          React and Tailwind
apps/server       Hono on Node or Cloudflare, serves the web app, the API and MCP
apps/desktop      Tauri around the web app, for Linux, Windows, Macs, Android and iPhones
```

**One engine everywhere.** It is TypeScript without any dependency on a platform and works on SQLite. The server runs it, the apps run it themselves, and the page without a server runs it in the browser. Each host only brings a database, a way to fetch and a few abilities such as writing files.

**The engine has a thread of its own.** Reading a hundred feeds keeps a processor busy for a while, and the app has to answer every tap in the meantime. So the apps run the engine in a worker ([`desktop-engine.ts`](../apps/web/src/client/desktop-engine.ts)), and [`apart.ts`](../packages/core/src/apart.ts) carries questions and answers between the two. Long work in the engine also calls [`breathe`](../packages/core/src/breathe.ts) between its steps, so that a question in between does not have to wait either.

**News come at the right moment.** [`rhythm.ts`](../packages/core/src/rhythm.ts) decides when to visit a feed again: when it usually has news, but not more often than its website wants. Websites with a hub tell the server themselves, see [`hubs.ts`](../apps/server/src/hubs.ts). On the free plan of Cloudflare, each visit costs one of the 100,000 rows that may be written in a day, and 15 feeds are visited per minute. On a phone, [`wifi.ts`](../packages/core/src/wifi.ts) lets feeds, emails and looked-up pictures wait for Wi-Fi, if the person wants that.

**Another way to read a file is no edit.** Each visit compares the articles with those from before, and marks what a website has changed as edited. Whoever changes which title or text comes out of the same file raises `parserVersion` in [`parse.ts`](../packages/core/src/feed/parse.ts). Then the first visit after an update takes the difference quietly.

**One list of commands.** Everything the app can do is a [command](../packages/core/src/commands) with a description, an input and an effect (`read`, `write` or `danger`). The screens, the HTTP API, MCP, plugins and the assistant all use the same list, so a new command works everywhere at once.

**The schemas come from the code.** What [`schemas`](schemas.md) tells others about exports, plugins, webhooks and the HTTP API is made from what the engine itself checks, in [`schemas.ts`](../packages/core/scripts/schemas.ts). After a change, `pnpm test -u` writes the files again, and their diff shows what it means for the files and plugins that people have. The page brings them online, and others name their addresses, so the files keep their names.

**The assistant knows the screens.** [`about.ts`](../packages/core/src/ai/about.ts) tells it where everything is. Whoever adds, moves or renames a page or button changes its line there too. A test fails when a name or page in it is no longer on the screen, or when a page of the settings is missing. [AGENTS.md](../AGENTS.md) says what belongs in there.

**Themes are layouts.** A theme in `apps/web/src/themes` decides how Home looks, not only its colors. The rest of the app is built from shared parts.

**Backgrounds of the themes are there twice.** AVIF takes half the space of WebP for the same look, and all common browsers show it. The WebKit of Ubuntu does not, and the Linux app runs in it, so only this app gets them as WebP. [`vite.config.ts`](../apps/web/vite.config.ts) chooses, and a test fails when one of the two is missing. In GNOME Web on Ubuntu, which has the same WebKit, the web app is without these pictures.

**The hall of Data center is a box with a picture on it.** The theme draws it with WebGL and without a library, in [`data-center`](../apps/web/src/themes/data-center). A picture lies on five planes as if a projector stood where its camera was. So it looks right from there, and the walls move like real ones as soon as the eye does. Open racks stand before the walls, each with a front, its lamps and its cables. These screens show how it is put together:

- [What you see, with the outlines of all planes](pictures/data-center/outlines.webp)
- [The hall from outside](pictures/data-center/from-outside.webp)
- [The layers of the open racks, pulled apart](pictures/data-center/layers-apart.webp)
- [One layer after the other](pictures/data-center/layers.webp)

## Themes on demand

The apps bring Airship, Night market, Station and Archive along. The pictures of every other theme are downloaded once, when somebody chooses it, and are then on the device for good. Those are Globe, Altitude, Circuit and Data center. Their layouts, colors, sounds and fonts are in the apps, so a theme that only changes the colors needs no download. The web app downloads nothing in advance and gets all pictures from the server it comes from.

- **A new theme** gets `onDemand: true` in [`packages/themes/src/index.ts`](../packages/themes/src/index.ts) and its pictures in [`on-demand.ts`](../packages/themes/src/on-demand.ts). Its screen asks for each of them with `usePicture`, because a picture may not be there yet, and names none in its CSS. A theme that draws everything itself has nothing to download and needs none of this.
- **They are on GitHub Pages**, beside the [page](#online-page). The build of the page writes them there, and the build of an app puts their addresses in their place, see [`pictures.ts`](../apps/web/pictures.ts). An app built from a branch finds a new picture only after the merge.
- **An older app keeps working.** The name of a file has the first half of its SHA-256 in it. An app asks for exactly the pictures it was built with and takes nothing else in their place. So a picture never goes away: before you change one, move the old file with its name into a new folder beside it, such as `old/1`, and it keeps its address. The next time, that is `old/2`. [A test](../apps/web/test/pictures.test.ts) has a list of all names that were ever given, and each new one is added there.
- **Nothing breaks without a connection.** A color stands behind the page until the pictures are here, and the app tries again as soon as it is online. Whoever chooses such a theme by hand stays with the one before until everything is downloaded.

A copy of the project under another name changes the address in [`pictures.ts`](../apps/web/pictures.ts).

## Online page

The [page](https://pyrax.github.io/Flugpost/) is the web app with the engine in the browser. Visitors choose between the demo with two weeks of [invented news](../apps/web/src/client/demo) and [a Flugpost of their own](browser.md). At the end of its [check](../.github/workflows/check.yml), every push to main that changes more than texts puts it on GitHub Pages. In a copy of the repository, "GitHub Actions" has to be chosen once as the source under Settings, Pages. Until then, nothing goes online there. To let people sign in to Dropbox, add the secret `DROPBOX_CLIENT_ID`, see [Registration](sync.md#registration).

`?demo` in the address opens the demo at once, `?theme=station` starts it with another theme, and `?empty` shows the first start of the app. None of them changes what someone has chosen before.

**The demo** keeps what visitors change in their own browser, as one file in IndexedDB, and Settings, Demo resets it. Between two visits, the time of this file stands still, so its news does not get old. When the invented news or its photos change, a kept demo begins anew and takes only its settings along. After any other change it goes on, and the engine brings an older file up to date like any other database.

**A Flugpost of one's own** is in [`client/browser`](../apps/web/src/client/browser). It cannot ask for much: a web server that sends files, and no headers of its own.

- **The database** lies in the private files of the browser ([`database.ts`](../apps/web/src/client/browser/database.ts)), and only one tab can have it open. That one answers for all others ([`tabs.ts`](../apps/web/src/client/browser/tabs.ts)). When it is closed, or nobody sees it any more on a phone, the next one in line takes over ([`line.ts`](../apps/web/src/client/browser/line.ts)). A tab that is asleep keeps the files, and no other one can take them away. Then the page asks for that tab.
- **Websites** decide whether a page may read them ([`http.ts`](../apps/web/src/client/browser/http.ts)). A browser never says that this was the reason, so a second question that wants no answer finds out whether the website is there. The engine then knows a `ShutOutError`, and does not count it as a failure of the feed.
- **News of closed websites** come from another device through the storage ([`newsfiles`](../packages/core/src/newsfiles)). All that the devices have to agree on is in the names of these files, and for whole articles in the small `.index` files, which each device joins in its table `shared_texts`. Older versions stay in use for long, so change nothing about names and form, and only add. The first of these versions know nothing of the `.start` files, and later ones nothing of `.texts` and `.index`.
- **Without a connection**, the [service worker](../apps/web/public/sw.js) brings the files. The build writes the list of them, `files.json`.

## Desktop app

You need [Rust and what Tauri needs on your system](https://tauri.app/start/prerequisites/).

```sh
pnpm --filter @flugpost/desktop dev
pnpm --filter @flugpost/desktop build     # .deb, .rpm and .AppImage, .exe or .dmg
```

Each system can only build its own app. Without a Windows computer or a Mac, start the workflow "Desktop" on GitHub and download the result.

All three are the same code. What differs is in [`computer.rs`](../apps/desktop/src-tauri/src/computer.rs), in [`notices.rs`](../apps/desktop/src-tauri/src/notices.rs) for the notifications, and in `tauri.windows.conf.json` and `tauri.macos.conf.json`. Linux shows the page with WebKitGTK, Windows with Edge and a Mac with Safari, so look at a new screen in Chromium and WebKit.

The apps offer Google Drive, Dropbox and OneDrive only when they were built with a [registration](sync.md#registration).

## Android app

You need [Rust, the Android SDK, its NDK](https://tauri.app/start/prerequisites/#android) and Java 21, or start the workflow "Android" on GitHub and download the result.

```sh
rustup target add aarch64-linux-android
pnpm --filter @flugpost/desktop android     # .apk, in src-tauri/gen/android/app/build/outputs
```

The app runs on phones with a 64-bit system, from Android 8 on. It is the web app in a window of its own, with the engine and a database on the phone. What Android adds is in [a few Kotlin files](../apps/desktop/src-tauri/gen/android/app/src/main/java/io/github/pyrax/flugpost):

- `MainActivity.kt` is the window. It tells the page how much the bars of Android cover, and shows the start picture until there is something to read.
- `Phone.kt` answers the page: notifications, voices, folders and files, and passing something on to other apps. The other side of it is [`phone.ts`](../apps/web/src/client/phone.ts). A new command also needs its name in [`build.rs`](../apps/desktop/src-tauri/build.rs).
- `Ai.kt` asks Gemini Nano, the AI of some Android phones, through [ML Kit](https://developers.google.com/ml-kit/genai/prompt/android/get-started). An emulator never has it.
- `Arrival.kt` reads where someone wants to go who comes from a notification, a link or another app.
- `Push.kt` receives the messages of a server through [UnifiedPush](https://unifiedpush.org/kdoc/connector/), once someone turned that on. The rest is in [`push.ts`](../packages/core/src/push.ts) for the server and [`phone-push.ts`](../packages/core/src/phone-push.ts) for the phone.
- `RefreshJob.kt` looks for news about every 30 minutes while nobody uses the app. It does so on any network, because sync and summaries do not wait for Wi-Fi, and the engine decides what does. When Android has closed the app, `BackgroundPage.kt` runs [`background.ts`](../apps/web/src/client/background.ts) in a web view without a window. Tauri needs a window, so [`background.rs`](../apps/desktop/src-tauri/src/background.rs) gives this page its database and its network.

To look into the page, build the app with `FLUGPOST_TEST=yes` and open `chrome://inspect`. While the app is not on the screen, `adb shell cmd jobscheduler run -f io.github.pyrax.flugpost 1` looks for news right away.

The folder is called `gen`, but only `buildSrc` and the settings of Gradle come from Tauri. The rest is written by hand.

## iPhone app

It is the web app as well, and not part of the releases yet. So far it has only run in the simulator.

Only a Mac with Xcode 26 can build it. Without one, start the workflow "iPhone" on GitHub and download the result.

```sh
rustup target add aarch64-apple-ios
pnpm --filter @flugpost/desktop iphone     # .ipa, in src-tauri/gen/apple/build/arm64
```

Nobody has signed this file, and an iPhone only opens signed apps. There are two ways:

- **With a free Apple account:** a program such as [Sideloadly](https://sideloadly.io) signs it on a Windows computer or a Mac and puts it on the iPhone. Apple lets such an app run for 7 days, then it has to be done again.
- **With the [Apple Developer Program](https://developer.apple.com/programs/)** for 99 US dollars a year: the app can go to TestFlight and the App Store. GitHub can sign it then, so it takes no Mac.

Tauri makes the project for Xcode anew each time, in `gen/apple`. What an iPhone adds is in [`ios/Sources`](../apps/desktop/src-tauri/ios/Sources):

- `Phone.swift` answers the page, as `Phone.kt` does on Android. The commands have the same names.
- `Frame.swift` is what lies around the page: the start picture, the color of the clock at the top, room for the keyboard, and the swipe from the left edge that goes back.
- `Notes.swift` shows notifications, and `Arrival.swift` keeps where a notification or a link leads until the page asks for it.
- `Refresh.swift` looks for news while nobody sees the app. iOS decides when: a round of half a minute now and then, and a longer one at night while the iPhone charges. The page of the window does the work, so it must not sleep.
- `Folders.swift` keeps access to a folder that the person chose, and `Chooser.swift` shows the window for that.
- `Voice.swift` reads aloud, `Network.swift` knows about Wi-Fi, and `Ai.swift` asks Apple Intelligence.

`Info.ios.plist` and `tauri.ios.conf.json` hold the settings, and `ios/Start` the start picture.

The simulator leaves out some of it. It never wakes the app for news, and it lets the app into every folder. On the computers of GitHub, Apple Intelligence says there that it is ready, but answers nothing. Before the App Store, the app also needs a [privacy manifest](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files).
