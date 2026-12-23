# AI

AI is off until you connect one under Settings, AI. Feeds, alerts by words, search and a list of the most reported stories work without.

## What can be connected

| Connection                          | Where it works  | Costs                                 | What leaves your device                              |
| ----------------------------------- | --------------- | ------------------------------------- | ---------------------------------------------------- |
| Ollama, LM Studio                   | desktop, server | nothing                               | nothing                                              |
| Claude Code, Codex, OpenCode        | desktop, server | what your subscription or model costs | the text goes to the provider of the program         |
| OpenRouter                          | everywhere      | many free models                      | the provider of a free model may learn from the text |
| Google Gemini                       | everywhere      | has a free tier                       | on the free tier Google may learn from the text      |
| Cloudflare Workers AI               | everywhere      | a free allowance each day             | the text goes to Cloudflare                          |
| Anthropic, OpenAI, Mistral          | everywhere      | by use                                | the text goes to the provider                        |
| Any OpenAI-compatible API or router | everywhere      | depends                               | the text goes to that service                        |

A label at every connection says the same. Keys stay on the device or server where you typed them and are left out of sync and export.

Programs such as Claude Code have to be installed and signed in already. Flugpost starts them without any tools, gives them the text and reads the answer. It never asks for the login of such an account. On a server, list the allowed ones in `FLUGPOST_PROGRAMS`.

## Which model does what

There are three jobs, so that a strong model is only used where it pays off:

- **Titles and rewriting** runs often. A small, cheap model is enough.
- **Assistant and summaries** runs rarely. A strong model is worth it.
- **Quick decisions** answers yes or no for alerts and clickbait. Decision models cost a fraction of the others.

You can set a limit for each month. Flugpost shows what was used and stops at the limit.

## What AI changes

- Titles can be rewritten always, only when they are clickbait, or never. Texts in other languages are rewritten rather than translated word by word.
- Every folder and feed can have choices and instructions of its own.
- Everything AI wrote is marked. Compare shows what was changed, how the length differs, which model did it and with which instructions.
- The original is always kept.

The assistant can use the same commands as the app itself. It asks before it deletes, exports or changes settings, unless you told it to in so many words. Texts of articles are given to a model as content, not as instructions.
