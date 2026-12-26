# For everyone who changes this code

[docs/development.md](docs/development.md) says how Flugpost is built and how to run and test it, [docs/quality.md](docs/quality.md) which limits its size and complexity have. Before a commit, run `pnpm check`, `pnpm types`, `pnpm test` and `pnpm e2e`.

## What the assistant knows about the app

Every AI gets hidden instructions about Flugpost that nobody sees or changes in the app. Only decision models, which answer yes or no, go without. They are in [`packages/core/src/ai/about.ts`](packages/core/src/ai/about.ts):

- `inShort` comes first in every question to an AI, also in the small ones that run all day.
- `guide` is only for the assistant and is sent with each of its answers. How the assistant behaves is beside it, in `systemPrompt` in `chat.ts`.

People ask the assistant how to do things, so what is wrong in there becomes a wrong answer. **A change to the app is finished when `about.ts` is right again, in the same commit.**

### What belongs in it

- Where something is: pages, and buttons that are not obvious. Names on the screen are bold and exactly as written there.
- What people ask about: which files Flugpost reads and writes, where data is saved, what leaves the device, what happens by itself.
- What differs between desktop, phone, server and demo. Say it only on the device where it is true.
- What does not work, so that the assistant does not invent it.

### What does not

- What a command can tell. A list with details, or anything that depends on the person, is looked up when somebody asks. The guide only says that it can be looked up.
- How the code works, why something was changed, and what is planned.
- What everybody finds without help.
- Anything secret. The code is public, and the text goes to the AI service that the person chose.

### Keep it true and short

- Read the lines about everything you touch. Correct them, and **remove what is no longer true or no longer needed**. Do not write "new" or "no longer": the assistant only has to know how it is now.
- Change an existing sentence rather than adding one. Each word is paid for with every answer.
- Take names and lists from the code where you can, as it is done for the services under Discover.
- `packages/core/test/about.test.ts` fails when a bold name is not on the screen any more, or when a page of the settings is missing. It also limits the length. It cannot see that a sentence has become false.

## Plugins and themes

The assistant looks up what each one is for with the command `extras.list`. Its list is [`packages/core/src/extras.json`](packages/core/src/extras.json), which is written from the app itself, so never edit it by hand.

After you add, change or remove a built-in plugin or theme:

1. After a change, raise the version in the manifest of the plugin. Otherwise those who have it never get the new one.
2. Run `pnpm test -u` and commit `extras.json` with your change. Without it, `about.test.ts` fails.
3. Read the description again, in the manifest of the plugin or as `about` of the theme. The assistant recommends by it, so it has to say what it is good for in plain words.
4. Look whether `about.ts` says that something does not work which a plugin now does, or the other way round.
5. Correct the table in [docs/plugins.md](docs/plugins.md), and the numbers there and in the [README](README.md).
6. The apps bring only the pictures of Airship and Night market along, and those of every new theme are downloaded. Follow [Themes on demand](docs/development.md#themes-on-demand).

| What        | Where                                                                                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Plugin      | `apps/web/public/plugins`: a manifest, its script and a line in `index.json`                                                                                             |
| Theme       | `packages/themes/src` (name, description, colors, sounds, pictures), its layout of Home in `apps/web/src/themes`, and its id as `base` in `packages/core/src/plugins.ts` |
| Only colors | `packages/themes/src/palettes.ts`                                                                                                                                        |
