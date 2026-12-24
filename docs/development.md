# Development

You need Node 22.13 or newer and pnpm.

```sh
pnpm install
pnpm demo     # the web app with invented news, no server
pnpm dev      # the web app with a real server
```

| Command              | What it does                                                                    |
| -------------------- | ------------------------------------------------------------------------------- |
| `pnpm check`         | Format, lint, complexity, unused and copied code, `pnpm fix` repairs the format |
| `pnpm types`         | Types of all packages                                                           |
| `pnpm test`          | Tests of the engine, the server and the themes, about three seconds             |
| `pnpm e2e`           | A few flows in Chrome through the demo, about ten seconds                       |
| `pnpm measure`       | Sizes of the web and the phone app, see [Size and complexity](quality.md)       |
| `pnpm check:catalog` | Visits the feeds under Discover                                                 |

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

**The engine has a thread of its own.** Reading a hundred feeds keeps a processor busy for a while, and the app has to answer every tap in the meantime. So the desktop app runs the engine in a worker ([`desktop-engine.ts`](../apps/web/src/client/desktop-engine.ts)), and [`apart.ts`](../packages/core/src/apart.ts) carries questions and answers between the two. Long work in the engine also calls [`breathe`](../packages/core/src/breathe.ts) between its steps, so that a question in between does not have to wait either.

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

**The first frame is complete.** Lynx draws the first screen on the main thread, while the engine and the database are still starting on another one. So the app keeps what Home shows whenever someone leaves it and after every look for news ([`front.ts`](../packages/app/src/front.ts), `Front.kt`), and the next start draws that at once. Everything on Home therefore has to work before the engine is there: it may only show what `packFront` collects. When the engine is ready, the page stays as it is, and a button offers articles that arrived since.
