import { feedId } from '@flugpost/core/feed/parse'
import { wait } from '../../app/wait.ts'
import { demoBriefing, demoComparisons, demoRewrites, demoSummary } from './content.ts'

type Message = {
  role: string
  content?: string | null
  tool_calls?: { function: { arguments: string } }[]
}

/** Puts the numbers of the sources in. A sentence without its source is left out, as a real AI is told to. */
const cite = (template: string, listing: string) =>
  template
    .split('\n')
    .flatMap((line) => {
      let isKnown = true
      const text = line.replace(/\s*\{\{(.+?):(.+?)\}\}/g, (_, outlet: string, start: string) => {
        const at = listing.indexOf(`] ${outlet}: ${start}`)
        isKnown &&= at > 0
        return ` ${listing.slice(listing.lastIndexOf('[', at), at + 1)}`
      })
      return isKnown ? [text] : []
    })
    .join('\n')

/** The prepared summary with the parts that the articles are about. */
function summarize(listing: string): string {
  const [start = '', ...parts] = demoSummary.split('\n\n## ')
  const known = parts.map((part) => cite(part, listing)).filter((part) => part.includes('\n'))
  const isWhole = known.length === parts.length
  const reason =
    'This text was prepared for the demo and does not cover everything. In the full app, your AI writes it about your articles.'
  return [isWhole ? start : reason, ...known].join('\n\n## ')
}

interface Topic {
  /** Words of a question that belong to it. */
  about: RegExp
  /** What it looks up or changes first. */
  run?: { command: string; input: object }
  text: string | ((result: string) => string)
}

const link = (result: string, title: string, text: string) => {
  const before = result.slice(0, result.indexOf(title))
  const id = before.match(/"id":"([^"]+)"[^{}]*$/)?.[1]
  return id ? `[${text}](article:${id})` : text
}

/** What the demo can talk about. The first one that fits wins. `opening` names the article that is open. */
const topicsOf = (question: string, opening = ''): Topic[] => [
  {
    about: /alert me|benachrichtig/,
    run: {
      command: 'rules.save',
      input: {
        kind: 'alert',
        name: 'Night trains',
        spec: { terms: ['night train', 'sleeper train'] },
      },
    },
    text: (result) =>
      result.includes('said no')
        ? 'All right, no alert was set up.'
        : 'Done. You get an alert when an article mentions night trains or a sleeper train. You can change it under Settings, Notifications and alerts.',
  },
  {
    about: /folder|group/,
    run: {
      command: 'feeds.move',
      input: {
        ids: ['kernelweekly', 'cluster-notes', 'patchwork', 'nightdesk'].map((name) =>
          feedId(`https://${name}.example/feed`),
        ),
        folder: 'Computers',
      },
    },
    text: (result) =>
      result.includes('said no')
        ? 'All right, your folders stay as they are.'
        : 'Done. **Computers** has the four feeds about software and security now. The others were sorted by topic already.',
  },
  {
    about: /dark|light mode|theme/,
    run: {
      command: 'settings.update',
      input: { mode: /light/.test(question) ? 'light' : 'dark' },
    },
    text: (result) =>
      result.includes('said no')
        ? 'All right, nothing was changed.'
        : 'Done, the appearance is changed.',
  },
  {
    about: /text (bigger|larger)|(bigger|larger) text/,
    run: { command: 'settings.update', input: { textSize: 'large' } },
    text: (result) =>
      result.includes('said no')
        ? 'All right, the text stays as it is.'
        : 'Done, the text is larger now. You can change it at any time under Settings, Appearance.',
  },
  {
    about: /hardly|drop|unsubscribe/,
    run: { command: 'stats.reading', input: {} },
    text: 'Of the 141 articles that **Ledger & Loom** sent in the last 90 days, you opened 2. Your favorite is **Kernel Weekly**, with 8 of 10.\n\nStatistics under Feeds shows all numbers. You can unsubscribe there, or tell me to do it.',
  },
  {
    about: /astronomy|add a/,
    run: { command: 'discover.browse', input: { topic: 'Space', language: 'en' } },
    text: 'In the full app I would look through the well-known feeds about space and add one for you. The demo has no connection to the web, so nothing was added.',
  },
  {
    about: /obsidian|markdown/,
    text: 'Choose a folder in your vault under [Settings, Markdown and Obsidian](page:settings/markdown). From then on, every bookmark, note and summary appears there as a Markdown file. With the name of your vault, articles also get the button **Open in Obsidian**.',
  },
  ...demoComparisons
    .filter(({ about }) => about.test(`${opening} ${question}`))
    .map(({ query, text }) => ({
      about: /outlet|compare|differ/,
      run: { command: 'articles.list', input: { query, limit: 10 } },
      text,
    })),
  {
    about: /flugpost|install|download|free|iphone|android|windows|privacy|private|reset|start over/,
    text: '[Settings, Demo](page:settings/demo) says what Flugpost is, what the full app does and how to get it. You can also reset the demo there. Until then, your changes stay in this browser.',
  },
  {
    about: /today|happened|new|know/,
    run: { command: 'articles.list', input: { limit: 20 } },
    text: (result) =>
      `Three things stand out:\n\n1. ${link(result, 'Flaw in a popular image library', 'A flaw in a popular image library')} is already used in attacks. If you run a server that creates thumbnails, update it today.\n2. ${link(result, 'Night trains return', 'Night trains return')} to eleven European cities in March. Tickets go on sale on 12 January.\n3. ${link(result, 'Coffee prices reach', 'Coffee')} costs more than at any time since 1986.`,
  },
  {
    about: /^/,
    text: 'This demo answers only a few questions, because no real AI is connected. Try "What happened today that I should know?" or "Alert me about night trains." In the full app you connect the AI of your choice, see [Settings, Demo](page:settings/demo).',
  },
]

function talk(messages: Message[]): { text?: string; run?: Topic['run'] } {
  const last = messages.at(-1)
  const question = (messages.findLast(({ role }) => role === 'user')?.content ?? '').toLowerCase()
  const topics = topicsOf(question, messages[0]?.content ?? '')
  const { run, text } = topics.find(({ about }) => about.test(question)) as Topic
  if (run && last?.role !== 'tool') return { run }
  return { text: typeof text === 'string' ? text : text(last?.content ?? '') }
}

/** For one article, the demo shows what an AI could make of it. */
const rewriteOf = (system: string, user: string) => {
  const known = demoRewrites.find(({ title }) => user.startsWith(title))
  return /main points/.test(system) ? known?.points : known?.shorter
}

/** Stands in for an AI service, so the demo can show those parts without sending anything anywhere. */
export const demoAi = async (
  url: string,
  init: RequestInit | undefined,
  pause: (ms: number) => Promise<unknown>,
): Promise<Response> => {
  if (url.endsWith('/models'))
    return Response.json({ data: [{ id: 'demo-small' }, { id: 'demo-large' }] })
  const body = JSON.parse(String(init?.body)) as {
    messages: Message[]
    tools?: unknown[]
    stream?: boolean
  }
  const system = body.messages[0]?.content ?? ''
  const user = body.messages.at(-1)?.content ?? ''
  let text = ''
  let run: Topic['run']
  if (body.tools) ({ text = '', run } = talk(body.messages))
  else if (system.includes('You prepare news')) text = '[]'
  else if (system.includes('You brief')) text = cite(demoBriefing, user)
  else if (system.includes('You write a news summary')) text = summarize(user)
  else if (/main points|third of its length/.test(system) && rewriteOf(system, user))
    text = JSON.stringify({ text: rewriteOf(system, user) })
  else if (/main points/.test(system))
    text = JSON.stringify({
      text: 'The demo has no real AI, so this text is always the same.\n\n- In the full app, the main points of the article appear here.\n- You can always see the original.\n- "Compare" shows what was changed.',
    })
  else
    text = JSON.stringify({
      text: 'The demo has no real AI, so this text is always the same. In the full app, your version of the article appears here: shorter, simpler or in another language. You can always see the original, and "Compare" shows what was changed.',
    })
  await pause(run ? 500 : 900)
  const usage = {
    prompt_tokens: Math.round((system.length + user.length) / 4),
    completion_tokens: Math.round(text.length / 4),
  }
  const calls = run && [
    {
      index: 0,
      id: `call-${Date.now()}`,
      function: { name: 'run', arguments: JSON.stringify(run) },
    },
  ]
  if (!body.stream)
    return Response.json({ choices: [{ message: { content: text, tool_calls: calls } }], usage })
  const chunks = calls
    ? [{ tool_calls: calls }]
    : (text.match(/[\s\S]{1,14}/g) ?? []).map((content) => ({ content }))
  // Nobody watches how a summary is written.
  const isSeen = !/You brief|You write a news summary/.test(system)
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      async start(controller) {
        for (const delta of chunks) {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`),
          )
          if (isSeen) await wait(18)
        }
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`),
        )
        controller.close()
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )
}
