import { commands } from '@flugpost/core'
import type { Question, Reply } from '@flugpost/core/apart'
import { standInLine } from './line.ts'

/**
 * Several tabs share one engine, because only one of them can have the database open. The one that leads answers the
 * questions of all. When it is closed, the next one takes its place.
 */
interface Tab {
  /**
   * Opens the database, and returns what answers from then on. It waits for the files while `mayGoOn`, and tells with
   * `block` that this takes too long. Nothing comes back when it gave up.
   */
  lead(mayGoOn: () => boolean, block: () => void): Promise<Answer | undefined>
  /** Closes the database for another tab. */
  rest(): void
  /** Tells the page of this tab. */
  tell(reply: Reply): void
  /** Another tab runs a newer version, or this one cannot lead. */
  renew(): void
  /** A tab that is asleep still has the files, and only the person can wake it up. */
  block(): void
  fail(error: unknown): void
}

type Answer = (question: Question) => void

type Word =
  | { ask: Question }
  /** Whoever leads has got the question with this number. */
  | { heard: number }
  | { reply: Reply }
  /** A tab is about to answer, and may need long to load what it needs, or to get the files. */
  | { starts: true; isBlocked: boolean }
  /** From now on, this tab answers. */
  | { leads: true }
  /** Only for the version that comes with every word. */
  | { is: 'new' | 'here' }

interface Waiting {
  question: Question
  /** "here" is with the engine of this tab. */
  at: 'sent' | 'heard' | 'here'
  /** When the others got it. */
  since: number
}

/** An engine hears every question long before. Else its tab is asleep, as phones do it with those that nobody sees. */
const patience = 8000
/** For so long, a tab that nobody sees any more finishes what it has begun. */
const lastWork = 4000

const isRead = ({ name }: Question) =>
  !(name in commands) || commands[name as keyof typeof commands].effect === 'read'

/** Something that is not written yet, and that no other tab takes care of. */
const isUnsaved = ({ question, at }: Waiting) => at !== 'heard' && !isRead(question)

export function joinTabs({ lead, rest, tell, renew, block, fail }: Tab) {
  const others = new BroadcastChannel('flugpost')
  const waiting = new Map<number, Waiting>()
  /** The questions of others. One that comes twice, while the lead changes, must not add something twice. */
  const met = new Set<number>()
  let isSeen = false
  let leftAt = 0
  /** Set while the database is open here. */
  let answer: Answer | undefined
  let watch: ReturnType<typeof setTimeout> | undefined

  const say = (word: Word) => others.postMessage({ ...word, from: __BUILT__ })

  const line = standInLine<Answer>({
    // The page saves what someone has typed at the moment when they leave it. That still has to be written.
    isWanted: () =>
      isSeen || (Date.now() - leftAt < lastWork && [...waiting.values()].some(isUnsaved)),
    async open(mayGoOn) {
      let isBlocked = false
      const starts = () => say({ starts: true, isBlocked })
      const saying = setInterval(starts, patience / 4)
      starts()
      return lead(mayGoOn, () => {
        isBlocked = true
        starts()
        block()
      }).finally(() => clearInterval(saying))
    },
    begin(next) {
      answer = next
      say({ leads: true })
      moveAll()
    },
    close: rest,
    end(how, error) {
      answer = undefined
      for (const entry of waiting.values()) {
        if (entry.at !== 'here') continue
        // Reading may be done somewhere else now. Everything else goes on when this tab leads again.
        if (isRead(entry.question)) entry.at = 'sent'
        else if (how === 'robbed') interrupt(entry)
      }
      if (how === 'broken') fail(error)
    },
  })

  function leave(): void {
    leftAt = Date.now()
    setTimeout(line.check, lastWork)
  }

  function settle(reply: Reply): void {
    if (!('event' in reply) && !waiting.delete(reply.id)) return
    tell(reply)
    line.check()
  }

  function route(entry: Waiting): void {
    const { question } = entry
    entry.at = answer ? 'here' : 'sent'
    entry.since = Date.now()
    if (answer) return void answer(question)
    say({ ask: question })
    if (isSeen || !isRead(question)) line.claim()
    look()
  }

  /** Takes the lead away when nobody has heard a question for long. */
  function look(): void {
    clearTimeout(watch)
    const sent = [...waiting.values()].filter(({ at }) => at === 'sent')
    if (sent.length === 0 || !isSeen || line.hasBegun()) return
    const wait = Math.min(...sent.map(({ since }) => since)) + patience - Date.now()
    if (wait <= 0) line.claim(true)
    else watch = setTimeout(look, wait)
  }

  /** Whoever leads now knows nothing of what the one before was asked. */
  function moveAll(): void {
    for (const entry of waiting.values()) {
      if (entry.at === 'here') continue
      if (entry.at === 'heard' && !isRead(entry.question)) interrupt(entry)
      else route(entry)
    }
  }

  /** It may be done already, and nobody knows. */
  const interrupt = ({ question: { id } }: Waiting) =>
    settle({ id, problem: 'This was interrupted. Try it again.', status: 503 })

  /** Another tab asks. */
  function serve(question: Question): void {
    const { id } = question
    if (!answer || met.has(id)) return
    if (met.size > 1000) met.clear()
    met.add(id)
    say({ heard: id })
    answer(question)
  }

  others.addEventListener('message', ({ data }: MessageEvent<Word & { from: number }>) => {
    if (data.from > __BUILT__) return renew()
    if (data.from < __BUILT__) say({ is: 'here' })
    if ('ask' in data) serve(data.ask)
    else if ('heard' in data) {
      const entry = waiting.get(data.heard)
      if (entry?.at === 'sent') entry.at = 'heard'
      line.check()
    } else if ('starts' in data) {
      // A tab that was asleep itself hears of this late, and waits for nothing.
      if (data.isBlocked && [...waiting.values()].some(({ at }) => at === 'sent')) block()
      for (const entry of waiting.values()) entry.since = Date.now()
    } else if ('reply' in data) settle(data.reply)
    else if ('leads' in data) moveAll()
  })
  say({ is: 'new' })

  return {
    ask(question: Question): void {
      // Whoever saves something in a tab that nobody sees gets the same time once more.
      if (!isSeen && !isRead(question)) leave()
      const entry: Waiting = { question, at: 'sent', since: 0 }
      waiting.set(question.id, entry)
      route(entry)
    },
    /** What the engine of this tab says. */
    reply(reply: Reply): void {
      if ('event' in reply || !waiting.has(reply.id)) say({ reply })
      settle(reply)
    },
    /** Someone uses this tab, so it leads as soon as it can. */
    come(): void {
      isSeen = true
      line.claim()
      if (!answer) for (const entry of waiting.values()) if (entry.at === 'sent') route(entry)
    },
    /** Makes room for another tab. */
    go(): void {
      isSeen = false
      leave()
      line.check()
    },
    isLeading: () => Boolean(answer),
  }
}
