# Development

You need Node 22.13 or newer and pnpm.

```sh
pnpm install
pnpm demo     # the web app with invented news, no server
pnpm dev      # the web app with a real server
```

| Command              | What it does                                                                        |
| -------------------- | ----------------------------------------------------------------------------------- |
| `pnpm check`         | Format, lint, complexity, unused and copied code. `pnpm fix` repairs what it can    |
| `pnpm types`         | Types of all packages                                                               |
| `pnpm test`          | Tests of the engine, the server and the themes, about three seconds                 |
| `pnpm e2e`           | A few flows in Chrome through the demo, about ten seconds                           |
| `pnpm measure`       | Sizes of the apps and complexity of the code, see [Size and complexity](quality.md) |
| `pnpm check:catalog` | Visits the feeds under Discover                                                     |

## How it is built

```
packages/core     the engine: feeds, search, rules, summaries, AI, sync, Markdown
packages/app      what the web and the phone share: data, language, logic of the screens
packages/themes   colors, sounds and pictures of the five themes
apps/web          React and Tailwind
apps/server       Hono on Node or Cloudflare, serves the web app, the API and MCP
apps/desktop      Tauri around the web app
apps/phone        Lynx with its own screens and a small Android app around them
```

**One engine everywhere.** It is TypeScript without any dependency on a platform and works on SQLite. The server runs it, the desktop and the phone run it in the app, and the demo runs it in the browser. Each host only brings a database, a way to fetch and a few abilities such as writing files.

**One list of commands.** Everything the app can do is a [command](../packages/core/src/commands) with a description, an input and an effect (`read`, `write` or `danger`). The screens, the HTTP API, MCP, plugins and the assistant all use the same list, so a new command works everywhere at once.

**Themes are layouts.** A theme in `apps/web/src/themes` decides how Home looks, not only its colors. The rest of the app is built from shared parts.

## Linux app

You need [Rust and the libraries for Tauri](https://tauri.app/start/prerequisites/).

```sh
pnpm --filter @flugpost/desktop dev
pnpm --filter @flugpost/desktop build     # .deb, .rpm and .AppImage
```

## Android app

You need the Android SDK and Java 21, or start the workflow "Android" on GitHub and download the result.

```sh
pnpm --filter @flugpost/phone build
cd apps/phone/android && ./gradlew assembleRelease
```

Both apps offer Google Drive, Dropbox and OneDrive only when they were built with a [registration](sync.md#registration).

The engine of Lynx lacks some things that browsers have. `apps/phone/src/web` adds them, and the tests compare each one with the real thing.
