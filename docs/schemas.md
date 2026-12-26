# JSON Schemas

The files that Flugpost reads and writes, and what it sends to other programs, are described as [JSON Schema](https://json-schema.org). With that, an editor completes and checks what you type, and a script knows what it gets.

| Schema                                                                                | What it describes                                                                                                                           |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [`export.schema.json`](https://pyrax.github.io/Flugpost/schemas/export.schema.json)   | The file of **Export everything** under Settings, Import and export: feeds, folders, alerts, filters, settings, bookmarks, notes, summaries |
| [`plugin.schema.json`](https://pyrax.github.io/Flugpost/schemas/plugin.schema.json)   | The manifest of a [plugin or theme](plugins.md#write-one)                                                                                   |
| [`webhook.schema.json`](https://pyrax.github.io/Flugpost/schemas/webhook.schema.json) | What arrives at a [webhook](connectors.md#any-other-service), n8n, Zapier, Make and Power Automate                                          |
| [`openapi.json`](https://pyrax.github.io/Flugpost/schemas/openapi.json)               | The [HTTP API](markdown.md#http-api) as OpenAPI 3.1, with a JSON Schema for the input of every command                                      |

They are also in the folder [`schemas`](../schemas).

## In an editor

Name the schema in the first line of a manifest. VS Code, JetBrains, Zed and others then show what each field is for, offer the commands and colors there are, and mark mistakes. A file of **Export everything** names its schema by itself. VS Code first marks the address as untrusted: choose **Configure Trusted Domains** in its quick fix and trust the domain.

```json
{
  "$schema": "https://pyrax.github.io/Flugpost/schemas/plugin.schema.json",
  "flugpost": 1
}
```

The schema of the manifest is stricter than the app in one point: it also marks fields that Flugpost does not know, because most of them are typing mistakes.

## Check a file

```sh
pipx run check-jsonschema --schemafile https://pyrax.github.io/Flugpost/schemas/export.schema.json flugpost-2026-12-26.json
```

The file stays on your computer. Only the schema is loaded. This also works for files of older versions, which do not name a schema yet.

## Write a file to import

A script can turn what you saved in another reader into a file for **Import**. Many fields can be left out, and the schema names those that cannot. Three things are in no schema:

- **A bookmark needs two more entries:** its feed in `feeds`, with `"deleted": true` if you do not want to follow it, and a line in `marks` that says when it was bookmarked.
- **The later time counts** when something is here already, so give `updatedAt` the time of the last change. What was removed in Flugpost since then comes back.
- **Not every mistake is told:** a setting or a rule that the schema refuses is left out without a word, and wrong `options` of a feed or folder are kept as they are. Most other mistakes stop the whole import. So check the file first.

## Ask the HTTP API

`openapi.json` works with tools for OpenAPI, such as Bruno, Postman or generators of code. For TypeScript:

```sh
npx openapi-typescript https://pyrax.github.io/Flugpost/schemas/openapi.json -o flugpost.d.ts
```

It describes what a command takes, but not yet what it answers.
