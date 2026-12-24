import { type Client, type CommandName, type Input, visitGap } from '@flugpost/core'
import { queries } from './data.ts'
import { firstPhotos, readStories, type Stories, showStories } from './home.ts'

/** What Home shows, kept from one start of the app to the next. It is there before the engine is. */
interface Front {
  answers: Answer[]
  /** The greeting is another one when the next visit begins. */
  visit: { until: number; now: Answer[]; next: Answer[] }
  stories: Stories
}
type Answer = [name: CommandName, input: object, output: unknown]

/** Collects what the next start shows first. The text is empty as long as there are no articles. */
export async function packFront(client: Client): Promise<{ text: string; photos: string[] }> {
  const ask = async <Name extends CommandName>(name: Name, input: Input<Name>): Promise<Answer> => [
    name,
    input,
    await client.call(name, input),
  ]
  const now = Date.now()
  const next = await client.call('home.get', { at: now + visitGap + 1 })
  const [stories, counts, settings, ...answers] = await Promise.all([
    readStories(client),
    client.call('home.get', {}),
    client.call('settings.get', {}),
    ask('plugins.list', {}),
    ask('notices.list', {}),
    ask('notices.list', { status: 'new' }),
    ask('feeds.list', {}),
  ])
  if (stories.page.articles.length === 0) return { text: '', photos: [] }
  // An AI would write the briefing when it is asked for, so only one that is there already comes along.
  const briefing =
    settings.ai.briefing && counts.since
      ? await client.call('summaries.get', { id: `visit-${counts.since}` }).catch(() => undefined)
      : undefined
  answers.push(['settings.get', {}, settings])
  const visit: Front['visit'] = {
    until: (next.since ?? now) + visitGap,
    now: [['home.get', {}, counts]],
    next: [['home.get', {}, next]],
  }
  if (briefing) visit.now.push(['summaries.visit', {}, briefing])
  const front: Front = { answers, visit, stories }
  return { text: JSON.stringify(front), photos: firstPhotos(stories) }
}

/** The screens do not have to wait for the engine. Their first questions are answered as soon as it is there. */
export function earlyClient(engine: Promise<Client>): Client {
  return {
    call: (name, input) => engine.then((client) => client.call(name, input)),
    subscribe(listener) {
      let stop: (() => void) | undefined
      let isOver = false
      void engine.then(
        (client) => {
          if (!isOver) stop = client.subscribe(listener)
        },
        () => {},
      )
      return () => {
        isOver = true
        stop?.()
      }
    },
  }
}

/** Gives the screens their data back before anything is drawn. They load it again as soon as the engine is there. */
export function unpackFront(text: string): void {
  if (!text) return
  const { answers, visit, stories } = JSON.parse(text) as Front
  for (const [name, input, output] of [
    ...answers,
    ...(Date.now() > visit.until ? visit.next : visit.now),
  ]) {
    const query = queries
      .getQueryCache()
      .build(queries, { queryKey: [name, input], initialData: output })
    query.state = { ...query.state, isInvalidated: true }
  }
  showStories(stories)
}
