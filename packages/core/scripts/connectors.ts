// Writes docs/connectors.md, so that its lists name what is really there: pnpm connectors
import { writeFileSync } from 'node:fs'
import { connectors } from '../src/connectors/index.ts'
import { groups } from '../src/connectors/types.ts'
import { sources } from '../src/feed/sources.ts'

const table = (head: string[], rows: string[][]) => {
  const widths = head.map((_, i) => Math.max(...[head, ...rows].map((row) => row[i]?.length ?? 0)))
  const line = (row: string[]) =>
    `| ${row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join(' | ')} |`
  return [head, widths.map((width) => '-'.repeat(width)), ...rows].map(line).join('\n')
}
const to = Object.entries(groups).map(([id, name]) => [
  name,
  connectors
    .filter((c) => c.group === id)
    .map((c) => c.name)
    .sort((a, b) => a.localeCompare(b))
    .join(', '),
])
const offered = sources.filter(({ gone }) => !gone)
const from = [...Map.groupBy(offered, ({ group }) => group)].map(([group, services]) => [
  group,
  services.map(({ name }) => name).join(', '),
])
writeFileSync(
  new URL('../../../docs/connectors.md', import.meta.url),
  `# Connections

## Bring things in

Under Feeds, Discover, Follow by name, you choose a service and type a name. Nobody has to look for the address of a feed. The search field understands links to these services too, and short forms such as \`@name@mastodon.social\`.

${table(['Kind', 'Services'], from)}

A project brings its own list: choose its \`package.json\`, \`composer.json\`, \`requirements.txt\`, \`pyproject.toml\`, \`Cargo.toml\`, \`go.mod\`, \`Gemfile\`, \`.csproj\` or an SBOM (CycloneDX or SPDX as JSON), and the new versions of its packages appear in the folder Releases.

A website without a feed can be followed too: Flugpost looks for the list of articles on the page. Podcasts and videos play inside the article.

## Send things out

Under Settings, Connections, you choose a service, enter what it asks for and get a test message. For every connection you decide what goes there on its own: bookmarks with notes, summaries, alerts or new articles. Everything can also be sent one at a time from the menu of an article.

${table(['Kind', 'Services'], to)}

Keys stay on your device or your server and are never shown again. When a service does not answer, Flugpost tries again later and tells you if something could not be sent. Sometimes a message arrives and only the answer gets lost. Services that recognize a message by its id do not take it twice, and in most places that keep things, Flugpost looks first whether it is there already. In other chats and notifications, such a message can arrive twice.

### Programs on your own computer

Obsidian, Joplin, Logseq, Trilium, SiYuan and the bridge for Signal run next to you. The desktop app reaches them at \`127.0.0.1\` right away.

On a server, \`127.0.0.1\` is the server itself. There you need three things:

1. The program listens on the network and not only on its own computer. Most have a setting for that. Joplin has none and needs a tunnel, for example with SSH.
2. You enter the address of that computer, such as \`http://192.168.1.20:27123\`.
3. The administrator allows it: \`FLUGPOST_ALLOW_PRIVATE_NETWORK=192.168.1.20:27123\`. Several addresses are separated by commas.

For Obsidian and Logseq, a [folder of Markdown files](markdown.md) often is the shorter way.

### Any other service

**Any other service** sends the request that you write. These words are replaced in the address and the content: \`{title}\`, \`{url}\`, \`{text}\`, \`{markdown}\`, \`{note}\`, \`{outlet}\`, \`{tags}\` and \`{date}\`. \`{delivery}\` stays the same when something is sent again because an answer got lost, and it can also stand in a header, such as \`Idempotency-Key: {delivery}\`.

\`\`\`json
{
  "title": "{title}",
  "link": "{url}",
  "labels": ["news", "{outlet}"]
}
\`\`\`

**Webhook** sends everything there is as JSON, without any setting: \`id\`, \`kind\` (\`article\`, \`summary\`, \`alert\` or \`news\`), \`title\`, \`url\`, \`text\`, \`markdown\`, \`tags\`, \`note\`, \`outlet\`, \`author\`, \`image\`, \`publishedAt\`, \`path\` and \`delivery\`. That is the quickest way into n8n, Node-RED, Zapier, Make or a script. The \`id\` stays the same when an article is sent again, for example with a new note, but an alert has one of its own. The \`delivery\` stays the same for every try to send the same thing, so whatever comes with a known one can be left out. A [JSON Schema](schemas.md) describes all of it.

For a service that only needs a link, such as a page with a share button, add your own link under Settings, Connections, for example \`https://links.example.org/add?url={url}\`.

## Write a connector

A connector is one object with its fields, a help text and a function that sends one item. A service should not get anything twice when only its answer got lost: give it the \`delivery\` of the item as an id if it recognizes one, or add a function that finds an item there. They are in [packages/core/src/connectors](../packages/core/src/connectors), and every platform shows a new one without more code. A source is one entry in [packages/core/src/feed/sources](../packages/core/src/feed/sources), often without a line of code: a name, an example and the pattern of its address.

[Plugins](plugins.md) add pages, panels and article actions without changing Flugpost. Programs and assistants can use the [HTTP API and MCP](markdown.md).
`,
)
