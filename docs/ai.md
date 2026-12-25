# AI

AI is off until you connect one under Settings, AI. Feeds, alerts by words, search and a list of the most reported stories work without.

## What can be connected

| Connection                          | Where it works      | Costs                                 | What leaves your device                              |
| ----------------------------------- | ------------------- | ------------------------------------- | ---------------------------------------------------- |
| Apple Intelligence                  | some iPhones        | nothing                               | nothing                                              |
| Gemini Nano                         | some Android phones | nothing                               | no text, but Google gets figures about speed and use |
| Ollama, LM Studio                   | desktop, server     | nothing                               | nothing                                              |
| Claude Code, Codex, OpenCode        | desktop, server     | what your subscription or model costs | the text goes to the provider of the program         |
| OpenRouter                          | everywhere          | many free models                      | the provider of a free model may learn from the text |
| Google Gemini                       | everywhere          | has a free plan                       | on the free plan Google may learn from the text      |
| Mistral                             | everywhere          | has a free plan                       | on the free plan Mistral may learn from the text     |
| Cloudflare Workers AI               | everywhere          | a free allowance each day             | the text goes to Cloudflare                          |
| Anthropic, OpenAI                   | everywhere          | by use                                | the text goes to the provider                        |
| Any OpenAI-compatible API or router | everywhere          | depends                               | the text goes to that service                        |

A label at every connection says the same. Keys stay on the device or server where you typed them and are left out of sync and export. “Change” in the menu of a connection takes a new key or address and keeps the models you chose.

A service of your own that does not list its models needs the name of one. Type it when you connect it.

For Cloudflare, open [Workers AI](https://dash.cloudflare.com/?to=/:account/ai/workers-ai) in the dashboard and choose “Use REST API”. The page makes the key, which it calls API token, and shows your account ID. Some of the models need a paid plan. The one Flugpost suggests does not.

Programs such as Claude Code have to be installed and signed in already. Flugpost gives them the text and reads the answer. It switches off what they could otherwise do on your computer:

- Claude Code gets no tools at all, no MCP servers and none of your settings. A key or an address in its settings file is not used either. Sign in with `claude auth login`, or set them as environment variables.
- Codex runs in its read-only sandbox, without commands, web search or plugins.
- OpenCode gets no tool.

It never asks for the login of such an account.

### On a phone

Some phones bring an AI along. Settings, AI says whether yours does, and switches it on for titles, short summaries and rewriting an article.

|                       | Android: Gemini Nano                                                                        | iPhone: Apple Intelligence                                                        |
| --------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Phones                | [Google's list](https://developers.google.com/ml-kit/genai), such as Pixel 9 and Galaxy S25 | [Apple's list](https://support.apple.com/en-us/121115), from the iPhone 15 Pro on |
| Before the first time | the phone downloads the model                                                               | it is switched on in the settings of the iPhone, with iOS 26 or newer             |

- It answers only while Flugpost is open. New articles wait until then, and so do alerts with a question unless another AI is chosen for quick decisions.
- It is a small model. It reads one article at a time, makes more mistakes than a large one, and cannot be the assistant or write the big summaries. An article of more than about 20,000 characters is too long for it to translate or to put into simpler words. It can shorten one of about 60,000, and find the main points of one of about 100,000.
- Google has tested it with English and Korean only. Other languages work, but not always as well.
- Phones limit how much an app may ask. Then the rest follows later.
- When the phone has no clear answer to the question of an alert, the alert comes anyway if one of its words fits. Without words it is only listed, and there is no notification.
- The screen stays on while the phone rewrites an article for you.
- Google allows apps to use Gemini Nano only for people who are at least 18 years old, see its [terms](https://developers.google.com/ml-kit/genai-terms).

The Android app can also use Ollama or LM Studio on a computer in the same Wi-Fi, with an address such as `http://192.168.1.20:11434`. They answer other devices only when “Expose Ollama to the network” is on in the settings of Ollama (or `OLLAMA_HOST=0.0.0.0` is set), and “Serve on Local Network” in those of LM Studio.

### On a server

- A program has to be installed on the server and listed in `FLUGPOST_PROGRAMS`. The Docker image contains none of them.
- Only administrators can use programs, because they run with the account that is signed in on the server.
- Ollama and LM Studio are on the private network of the server, which is closed. `FLUGPOST_ALLOW_PRIVATE_NETWORK=localhost:11434` opens this one place. From Docker, a program on the same computer has the address `http://host.docker.internal:11434/v1`, and the setting is `host.docker.internal:11434`. Ollama has to listen to more than the computer itself for this: `OLLAMA_HOST=0.0.0.0`. LM Studio has port 1234, and needs the switch “Serve on Local Network” in its server settings.

### For everyone on a server

An administrator can share a connection under Settings, AI, and set how many tokens each person may use a month. Nobody else sees the key. How much each person used is shown under People and groups. People who want the same, for example plain titles without wishes of their own, share the titles and short summaries, so the server pays once for an article and not once for each person. A whole article that is rewritten or translated is paid for each person who opens it. Whoever connects an AI of their own uses that one instead.

## Which model does what

There are three jobs, so that a strong model is only used where it pays off:

- **Titles and rewriting** runs often. A small, cheap model is enough.
- **Assistant and summaries** runs rarely. A strong model is worth it.
- **Quick decisions** answers yes or no for alerts and clickbait. Decision models cost a fraction of the others.

You can set a limit for each month. Flugpost shows what was used and stops at the limit. Then there is no briefing on Home until the next month, and a summary is a list of the most reported stories.

## What AI changes

- Titles can be rewritten always, only when they are clickbait, or never. Texts in other languages are rewritten rather than translated word by word. When an outlet corrects its title or the beginning of its text, the original comes back and AI reads the article once more. An article that you have read, or that is older than three days, keeps what AI wrote about it, unless its title was corrected.
- With **Translate whole articles too** under Settings, AI, an article in another language is translated as soon as you open it. It is off at first, because it uses more than titles and summaries do. The paragraphs appear one after the other, and nothing moves that is already there. Original is one tap away from the first moment. Films and sound stay above the text, and a line below it says when pictures, tables, formulas or code are only in the original. When you leave the article or the connection breaks, it goes on later where it stopped, and after a new start of the app with the part of a long article that was not finished. When the website edits an article, it is translated again the next time you open it, and while you are reading only when you ask for it. Main points and other versions that you asked for stay, and a line above them says so and offers a new one. An article stays as it is when Flugpost is not sure about its language, for example because it has hardly any whole sentences and the feed does not name one.
- Every folder and feed can have choices and instructions of its own.
- Everything AI wrote is marked. A summary by AI stands in the lists, and above the text of its article when that is not by AI as well. “Use the original” takes it away. “Show the changes” below a title opens the original right below the summary, with how the length differs, the reason, which model did it and with which instructions.
- Main points, shorter and simpler versions are made from the whole article. A very long one goes to the model part by part, which takes longer and costs more. If that breaks off, ask for the same version again, and only the missing parts are written. Titles, short summaries and questions of alerts go by the beginning of an article, because they run for every new one.
- While AI rewrites an article, the menu with the wand has “Stop”. When you ask for another version in the meantime, only that one is written.
- Above a rewritten article, “Original” brings back its title and its text, here and in the lists. “Compare” shows both versions of a rewritten article in one, and the AI version stays the text to read. Where only some words of a paragraph differ, the new ones are marked, and those that went are struck through where they were. Where a paragraph was written anew, its original stands small below it, or beside it on a wide screen. One without any of that is unchanged, and what the AI left out is one tap away. Your device finds out which paragraphs belong together, without asking an AI again, also when the AI has changed their order. In a translation, it goes by names, numbers, the order and the length, so now and then a paragraph stands beside its neighbor, or a main point without its source.
- The original is always kept.
- When you sync and several devices have an AI, only one of them writes titles, short summaries and the summaries at a time of day, and the others [take them over](sync.md#several-devices-with-an-ai).

Texts of articles are given to a model as content, not as instructions. An article could still talk AI into writing an address that tells a stranger what else you read. So Flugpost leaves out pictures and links that AI wrote. Many chats also open every address in a message for a preview. In chats, emails, notifications, social networks and what you share, an address by AI is therefore only text and no link. Files, notes and automation services such as Zapier get it as it was written. The links to the sources of a summary stay.

[Emails](privacy.md#emails) that you read as feeds go to no AI until you allow it for a feed.

## What the assistant can do for you

The assistant can use the same commands as the app itself. For example:

- “Put the feeds that hardly ever publish into a new folder.”
- “Sort my feeds into folders by topic.”
- “Unsubscribe from everything about football, and switch to dark mode.”
- “Alert me about security flaws, but only from the feeds in Tech.”

It reads whole articles, also when a feed sent only the beginning. A very long one comes in parts, and it reads on by itself when your question needs that. In a long chat, it forgets first what it looked up first, and looks again when that matters.

It asks before every change to your feeds, folders, articles, notes, alerts, filters, summaries and settings. A task with many changes is one question. It names everything that would change, and says what is there now, so you can say no before anything happens. Writing something else instead of an answer means no as well.

What it changed has an **Undo** below the question, also days later. That brings back what was there before, except for what was changed again in the meantime. Nothing can take back a message that was sent or a file that was written.

A question that you typed and did not send is still there when you open the app again. It stays on that device and goes nowhere before you send it.

Without a question it only looks things up, looks for new articles, loads the text of an article and syncs, which Flugpost also does by itself. It asks before it opens an address that you did not type, and before it exports your feeds.

It never gets to your keys, accounts, plugins or imports and exports of everything. Those stay with you. It sees which services you connected, but not their keys, and can send an article to one of them after your yes.

This needs nothing to set up besides an AI. Other programs can do the same through [MCP](markdown.md#mcp), if you have a Flugpost server.

## What every AI knows about Flugpost

A few fixed lines come first in every question to an AI. They say what Flugpost is, so that nothing is mixed up with flights. The assistant also gets a guide to the app: where everything is, which files it reads and writes, where things are saved and what does not work. So you can ask it how to do something, and it links to the page. It looks up the themes and plugins when you ask about one, and knows which are installed. The guide adds about 3,500 tokens to each of its answers.

Neither is a setting, and the app does not show them beside the texts AI wrote. Both are in [`about.ts`](../packages/core/src/ai/about.ts). Decision models only answer yes or no and get neither.
