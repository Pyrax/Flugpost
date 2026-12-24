import type { Host } from '@flugpost/core'
import { demoBriefing, demoComparisons, demoSummary } from './content.ts'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Message = {
  role: string
  content?: string | null
  tool_calls?: { function: { arguments: string } }[]
}

/** Stands in for an AI service, so the demo can show those parts without sending anything anywhere. */
export function demoAi(now: () => number): Host['fetch'] {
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

  const talk = (
    messages: Message[],
  ): { text?: string; run?: { command: string; input: object } } => {
    const last = messages.at(-1)
    const question = (messages.findLast(({ role }) => role === 'user')?.content ?? '').toLowerCase()
    const result = last?.role === 'tool' ? (last.content ?? '') : undefined
    if (/alert me|benachrichtig/.test(question)) {
      if (!result)
        return {
          run: {
            command: 'rules.save',
            input: {
              kind: 'alert',
              name: 'Linux security',
              spec: { terms: ['Linux', 'CVE', 'kernel'], maxPerDay: 2 },
            },
          },
        }
      if (result.includes('said no')) return { text: 'All right, no alert was set up.' }
      return {
        text: 'Done. You get an alert when an article mentions Linux, CVE or kernel, at most twice a day. You can change it under Settings, Notifications.',
      }
    }
    if (/dark|light mode|theme/.test(question)) {
      if (!result)
        return {
          run: {
            command: 'settings.update',
            input: { mode: /light/.test(question) ? 'light' : 'dark' },
          },
        }
      return {
        text: result.includes('said no')
          ? 'All right, nothing was changed.'
          : 'Done, the appearance is changed.',
      }
    }
    if (/hardly|drop|unsubscribe/.test(question)) {
      if (!result) return { run: { command: 'stats.reading', input: {} } }
      return {
        text: 'You opened nothing from **Ledger & Loom** and **Orbit Report** in the last 30 days, although each sent 11 articles. Your favorite is **Kernel Weekly**.\n\nStatistics under Feeds shows all numbers. You can unsubscribe there, or tell me to do it.',
      }
    }
    if (/astronomy|add a/.test(question)) {
      if (!result)
        return { run: { command: 'discover.browse', input: { topic: 'Space', language: 'en' } } }
      return {
        text: 'In the full app I would look through the well-known feeds about space and add one for you. The demo has no connection to the web, so nothing was added.',
      }
    }
    if (/obsidian|markdown/.test(question))
      return {
        text: 'Choose a folder in your vault under [Settings, Markdown and Obsidian](page:settings/markdown). From then on, every bookmark, note and summary appears there as a Markdown file. With the name of your vault, articles also get the button **Open in Obsidian**.',
      }
    if (/outlet|compare|differ/.test(question)) {
      // The app names the article that is open in its first message.
      const story = demoComparisons.find(({ about }) =>
        about.test(`${messages[0]?.content} ${question}`),
      )
      if (story && !result)
        return { run: { command: 'articles.list', input: { query: story.query, limit: 10 } } }
      if (story) return { text: story.text }
    }
    if (/today|happened|new|know/.test(question)) {
      if (!result) return { run: { command: 'articles.list', input: { limit: 20 } } }
      const id = (title: string) => {
        const at = result.indexOf(title)
        return result.slice(0, at).match(/"id":"([^"]+)"[^{}]*$/)?.[1]
      }
      const link = (title: string, text: string) => {
        const found = id(title)
        return found ? `[${text}](article:${found})` : text
      }
      return {
        text: `Three things stand out:\n\n1. ${link('Flaw in a popular image library', 'A flaw in a popular image library')} is already used in attacks. If you run a server that creates thumbnails, update it today.\n2. ${link('Night trains return', 'Night trains return')} to eleven European cities in March. Tickets go on sale on 12 January.\n3. ${link('Coffee prices reach', 'Coffee')} costs more than at any time since 1986.`,
      }
    }
    return {
      text: 'This demo answers only a few questions, because no real AI is connected. Try "What happened today that I should know?" or "Alert me about security flaws in Linux, at most twice a day." In the full app you connect the AI of your choice.',
    }
  }

  return async (url, init) => {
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
    let run: { command: string; input: object } | undefined
    if (body.tools) ({ text = '', run } = talk(body.messages))
    else if (system.includes('You prepare news')) text = '[]'
    else if (system.includes('You brief')) text = cite(demoBriefing, user)
    else if (system.includes('You write a news summary')) text = cite(demoSummary, user)
    else if (/main points/.test(system))
      text = JSON.stringify({
        text: 'The demo has no real AI, so this text is always the same.\n\n- In the full app, the main points of the article appear here.\n- The original stays one click away.\n- "Compare" shows what was changed.',
      })
    else
      text = JSON.stringify({
        text: 'The demo has no real AI, so this text is always the same. In the full app, your version of the article appears here: shorter, simpler or in another language. The original stays one click away, and "Compare" shows what was changed.',
      })
    await wait(run ? 500 : 900)
    const usage = {
      prompt_tokens: Math.round((system.length + user.length) / 4),
      completion_tokens: Math.round(text.length / 4),
    }
    const calls = run && [
      { index: 0, id: `call-${now()}`, function: { name: 'run', arguments: JSON.stringify(run) } },
    ]
    if (!body.stream)
      return Response.json({ choices: [{ message: { content: text, tool_calls: calls } }], usage })
    const chunks = calls
      ? [{ tool_calls: calls }]
      : (text.match(/[\s\S]{1,14}/g) ?? []).map((content) => ({ content }))
    const encoder = new TextEncoder()
    return new Response(
      new ReadableStream({
        async start(controller) {
          for (const delta of chunks) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`),
            )
            await wait(18)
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
}
