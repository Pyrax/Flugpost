import { commands } from '@flugpost/core'
import type { Question, Reply } from '@flugpost/core/apart'

/**
 * Several tabs share one engine, because only one of them can have the database open. The one that leads answers the
 * questions of all. When it is closed, the next one takes its place.
 */
interface Tab {
  /** Opens the database, and returns what answers from then on. */
  lead(): Promise<(question: Question) => void>
  /** Closes the database for another tab. */
  rest(): void
  /** Tells the page of this tab. */
  tell(reply: Reply): void
  /** Another tab runs a newer version, or this one cannot lead. */
  renew(): void
  fail(error: unknown): void
}

type Word =
  | { ask: Question }
  /** Whoever leads has got the question with this number. */
  | { heard: number }
  | { reply: Reply }
  /** From now on, this tab answers. */
  | { leads: true }
  /** Only for the version that comes with every word. */
  | { is: 'new' | 'here' }

interface Waiting {
  question: Question
  /** "here" is with the engine of this tab. */
  at: 'sent' | 'heard' | 'here'
}

const name = 'flugpost'
/** An engine hears every question long before. Else its tab is asleep, as phones do it with those that nobody sees. */
const patience = 8000

const isRead = ({ name }: Question) =>
  !(name in commands) || commands[name as keyof typeof commands].effect === 'read'

export function joinTabs({ lead, rest, tell, renew, fail }: Tab) {
  const others = new BroadcastChannel(name)
  const waiting = new Map<number, Waiting>()
  /** The questions of others. One that comes twice, while the lead changes, must not add something twice. */
  const met = new Set<number>()
  /** Whether this tab has the lead, waits in line for it, or neither. */
  let place: 'none' | 'line' | 'lead' = 'none'
  let isWanted = false
  /** Set while the database is open here. */
  let answer: ((question: Question) => void) | undefined
  let leave = () => {}
  /** Whether it looks soon if anyone has heard the last question. */
  let isWatching = false

  const say = (word: Word) => others.postMessage({ ...word, from: __BUILT__ })

  function settle(reply: Reply): void {
    if ('event' in reply || waiting.delete(reply.id)) tell(reply)
  }

  function route(entry: Waiting): void {
    const { question } = entry
    entry.at = answer ? 'here' : 'sent'
    if (answer) {
      answer(question)
      return
    }
    say({ ask: question })
    if (!isWanted || isWatching) return
    isWatching = true
    setTimeout(wake, patience)
  }

  function wake(): void {
    isWatching = false
    if (place !== 'lead' && isWanted && [...waiting.values()].some(({ at }) => at === 'sent'))
      claim(true)
  }

  /** Whoever leads now knows nothing of what the one before was asked. */
  function moveAll(): void {
    for (const entry of waiting.values()) {
      const { question, at } = entry
      if (at === 'here') continue
      // It may be done already, and nobody knows.
      if (at === 'heard' && !isRead(question))
        settle({ id: question.id, problem: 'This was interrupted. Try it again.', status: 503 })
      else route(entry)
    }
  }

  async function work(): Promise<void> {
    // The person may have left this tab in the meantime.
    if (!isWanted) return
    place = 'lead'
    const isOver = new Promise<void>((done) => {
      leave = done
    })
    answer = await lead()
    say({ leads: true })
    moveAll()
    await isOver
  }

  /** With force, it takes the lead away from a tab that is asleep. That one hears of it when it wakes up. */
  function claim(isForced = false): void {
    if (place !== 'none' && !isForced) return
    place = 'line'
    navigator.locks
      .request(name, { steal: isForced }, work)
      .then(
        () => true,
        (error) => {
          if (error?.name === 'AbortError') return true
          fail(error)
          return false
        },
      )
      .then((isWell) => {
        place = 'none'
        if (answer) rest()
        answer = undefined
        // Reading may be done somewhere else now. Everything else goes on when this tab leads again.
        for (const entry of waiting.values())
          if (entry.at === 'here' && isRead(entry.question)) entry.at = 'sent'
        if (isWell && isWanted) claim()
      })
  }

  others.addEventListener('message', ({ data }: MessageEvent<Word & { from: number }>) => {
    if (data.from > __BUILT__) return renew()
    if (data.from < __BUILT__) say({ is: 'here' })
    if ('ask' in data) {
      const { id } = data.ask
      if (!answer || met.has(id)) return
      if (met.size > 1000) met.clear()
      met.add(id)
      say({ heard: id })
      answer(data.ask)
    } else if ('heard' in data) {
      const entry = waiting.get(data.heard)
      if (entry?.at === 'sent') entry.at = 'heard'
    } else if ('reply' in data) settle(data.reply)
    else if ('leads' in data) moveAll()
  })
  say({ is: 'new' })

  return {
    ask(question: Question): void {
      const entry: Waiting = { question, at: 'sent' }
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
      isWanted = true
      claim()
      if (!answer) for (const entry of waiting.values()) if (entry.at === 'sent') route(entry)
    },
    /** Makes room for another tab. */
    go(): void {
      isWanted = false
      leave()
    },
    isLeading: () => Boolean(answer),
  }
}
