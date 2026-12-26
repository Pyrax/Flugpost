/** What a tab does when it is its turn. */
interface Job<Open> {
  /** Someone sees this tab, or it still has something to write. */
  isWanted(): boolean
  /** Gives up, and returns nothing, once `mayGoOn` says no. */
  open(mayGoOn: () => boolean): Promise<Open | undefined>
  begin(open: Open): void
  close(): void
  /** "robbed": another tab took this one for asleep. After an error, it does not stand in line by itself again. */
  end(how: 'left' | 'robbed' | 'broken', error?: unknown): void
}

/** One time in line, and with the lead. */
interface Turn {
  quit: AbortController
  hasBegun?: boolean
  isOver?: boolean
}

const name = 'flugpost'

/** The tabs of this page stand in line for the lead. The browser gives it to the next one when a tab is closed. */
export function standInLine<Open>({ isWanted, open, begin, close, end }: Job<Open>) {
  let turn: Turn | undefined
  let isOpen = false
  /** The files can only be opened once, also by a tab that has lost its turn while it opened them. */
  let last: Promise<unknown> = Promise.resolve()
  let check = () => {}

  async function work(mine: Turn): Promise<void> {
    const mayGoOn = () => !mine.isOver && isWanted()
    // The person may have left this tab in the meantime.
    if (!mayGoOn()) return
    mine.hasBegun = true
    const opened = await open(mayGoOn)
    if (opened === undefined) return
    // The other tab wants the files now.
    if (mine.isOver) return close()
    isOpen = true
    begin(opened)
    await new Promise<void>((done) => {
      check = () => {
        if (!isWanted()) done()
      }
      check()
    })
  }

  /** With force, it takes the lead away from a tab that is asleep. That one hears of it when it wakes up. */
  function claim(isForced = false): void {
    if (turn && !isForced) return
    turn?.quit.abort()
    const mine: Turn = { quit: new AbortController() }
    turn = mine
    const finish = (how: 'left' | 'robbed' | 'broken', error?: unknown) => {
      mine.isOver = true
      if (turn !== mine) return
      turn = undefined
      if (isOpen) close()
      isOpen = false
      end(how, error)
      if (how !== 'broken' && isWanted()) claim()
    }
    navigator.locks
      .request(name, isForced ? { steal: true } : { signal: mine.quit.signal }, () => {
        const result = last.then(() => work(mine))
        last = result.catch(() => {})
        return result
      })
      .then(
        () => finish('left'),
        (error) => finish(error?.name === 'AbortError' ? 'robbed' : 'broken', error),
      )
  }

  return {
    claim,
    /** Has to be called when `isWanted` may say something else. */
    check: () => check(),
    /** Whether this tab leads, or is just opening the files. */
    hasBegun: () => Boolean(turn?.hasBegun),
  }
}
