import { beginning } from '../content/text.ts'
import { UserError } from '../context.ts'
import { type Part, readStructure } from './structure.ts'
import {
  ended,
  inTime,
  Lines,
  lettersOf,
  type Piece,
  readTokens,
  type Token,
  TooLate,
  type Wire,
} from './wire.ts'
import { bytesOf, folderName, inLine, quoted, readHeader } from './words.ts'

/**
 * Reads a mailbox over IMAP and can do nothing else. It opens folders with EXAMINE and takes parts of emails with PEEK,
 * so the server itself refuses changes, and nothing is marked as read. There are no commands here that move, answer or
 * delete an email, and none may be added.
 */
export interface Mailbox {
  folders(): Promise<MailFolder[]>
  open(folder: string): Promise<OpenFolder>
  /** The emails with a number of at least this one. */
  since(uid: number): Promise<number[]>
  /** Lets the server look through all emails of the folder. Many only find whole words. */
  find(choice: { from: string[]; subject: string[] }): Promise<number[]>
  heads(emails: { uids: number[] } | { newest: number; count: number }): Promise<Head[]>
  structures(uids: number[]): Promise<Map<number, Part | undefined>>
  /** The part with this path of several emails, or at least its beginning. `said` takes what the server refuses. */
  parts(
    uids: number[],
    path: string,
    size: number,
    said?: Mailbox['refused'],
  ): Promise<Map<number, Uint8Array>>
  /** Emails of the open folder that the server did not hand out, and what it said. */
  refused: Map<number, UserError>
  /** Somebody gave up in the middle, so nobody knows what this connection still has to say. */
  isLost?: boolean
  close(): void
}

export interface MailFolder {
  /** What the server calls it. */
  id: string
  name: string
}

export interface OpenFolder {
  count: number
  /** The numbers of emails stay the same for as long as this does. */
  validity: string
}

export interface Head {
  uid: number
  /** What tells it apart from all others and is the same in every folder. The first line is the address of the sender. */
  sign: string
  subject: string
  from: { name: string; address: string }
  sentAt: number
  arrivedAt: number
}

/** Folders that nobody wants to read news from. */
const useless = /\\(noselect|nonexistent|drafts|sent|trash|junk)\b/i

/** `connect` is for another connection to the same server, see `stayIn`. */
export async function openMailbox(
  wire: Wire,
  user: string,
  password: string,
  connect: () => Promise<Wire>,
): Promise<Mailbox> {
  const { run, open, fetch, close } = await stayIn(wire, connect, (run) =>
    signIn(run, user, password),
  )
  const refused: Mailbox['refused'] = new Map()
  const fetchEach = (uids: number[], wanted: string) => fetchAll(fetch, refused, uids, wanted)
  return {
    refused,
    async folders() {
      const answers = await run('LIST "" "*"')
      return answers.flatMap(({ name, tokens }): MailFolder[] => {
        const [flags, , id] = name === 'LIST' ? tokens() : []
        if (!Array.isArray(flags) || flags.some((flag) => useless.test(String(flag)))) return []
        const own = id instanceof Uint8Array ? lettersOf(id) : id
        return typeof own === 'string' && own && own.length < 500
          ? [{ id: own, name: folderName(own) }]
          : []
      })
    },
    async open(folder) {
      refused.clear()
      const answers = await open(folder)
      const lines = answers.map(({ line }) => line)
      const find = (pattern: RegExp) =>
        lines.map((line) => pattern.exec(line)?.[1]).find((found) => found !== undefined)
      return {
        count: Number(find(/^\* (\d+) EXISTS/i) ?? 0),
        validity: find(/\[UIDVALIDITY (\d+)\]/i) ?? '0',
      }
    },
    since: async (uid) =>
      // The server names the last email also when its number is lower.
      numbersIn(await run(`UID SEARCH UID ${uid}:*`)).filter((found) => found >= uid),
    async find({ from, subject }) {
      const pieces = [...anyOf('FROM', from), ...anyOf('SUBJECT', subject)]
      const isPlain = pieces.every((piece) => typeof piece === 'string')
      return numbersIn(await run(`UID SEARCH ${isPlain ? '' : 'CHARSET UTF-8 '}`, ...pieces))
    },
    async heads(emails) {
      const wanted = '(UID INTERNALDATE RFC822.SIZE ENVELOPE)'
      if ('uids' in emails) return headsIn(await fetchEach(emails.uids, wanted))
      const { newest, count } = emails
      if (count === 0) return []
      const places = `${Math.max(1, count - newest + 1)}:*`
      try {
        return headsIn(await fetch(`FETCH ${places} ${wanted}`))
      } catch (error) {
        if (!(error instanceof Refusal)) throw error
        const heads = headsIn(await fetchEach(numbersIn(await run(`UID SEARCH ${places}`)), wanted))
        if (heads.length === 0) throw error
        return heads
      }
    },
    async structures(uids) {
      const answers = await fetchEach(uids, '(UID BODYSTRUCTURE)')
      return new Map(
        factsIn(answers).map((facts) => [
          Number(facts.get('UID')),
          readStructure(facts.get('BODYSTRUCTURE')),
        ]),
      )
    },
    async parts(uids, path, size, said = refused) {
      const answers = await fetchAll(fetch, said, uids, `(UID BODY.PEEK[${path}]<0.${size}>)`)
      return new Map(
        factsIn(answers).flatMap((facts) => {
          const [, content = null] = [...facts].find(([name]) => name.startsWith('BODY[')) ?? []
          return content === null || Array.isArray(content)
            ? []
            : [[Number(facts.get('UID')), bytesOf(content)] as const]
        }),
      )
    },
    close,
  }
}

/** When connections end so often, the emails are not the reason. Finding one among 500 takes eleven. */
const mostEnds = 12

/**
 * Some servers hang up over an email that they cannot hand out, instead of saying no to it. So this goes on with another
 * connection, and the end of the last one counts as a no.
 */
async function stayIn(
  first: Wire,
  connect: () => Promise<Wire>,
  enter: (run: Run) => Promise<void>,
) {
  let folder = ''
  let ends = 0
  let isLeft = false
  const begin = async (wire: Wire) => {
    const run = talkOver(wire)
    try {
      await run.greeting()
      await enter(run)
    } catch (error) {
      wire.close()
      throw error
    }
    return { wire, run }
  }
  let line = await begin(first)
  const examine = () =>
    line.run('EXAMINE ', quoted(folder)).catch((error) => {
      if (error instanceof Refusal)
        throw new UserError('The mailbox no longer has this folder. Choose another one.')
      throw error
    })
  const close = () => {
    isLeft = true
    const { wire, run } = line
    // Politeness that nobody waits for.
    void inTime(run('LOGOUT'), 2000)
      .catch(() => {})
      .then(() => wire.close())
  }
  return {
    close,
    run: (...command: Command) => line.run(...command),
    open(name: string) {
      folder = name
      ends = 0
      return examine()
    },
    async fetch(command: string): Promise<Answer[]> {
      try {
        return await line.run(command)
      } catch (error) {
        // A server that says nothing would only keep everyone waiting again.
        if (error instanceof Refusal || error instanceof TooLate || isLeft || ++ends > mostEnds)
          throw error
        line.wire.close()
        line = await begin(await connect())
        if (isLeft) {
          close()
          throw error
        }
        await examine()
        throw new Refusal(error instanceof UserError ? error.message : ended)
      }
    },
  }
}

/** What the server says no to. The words of the server are in the message. */
class Refusal extends UserError {}

interface Answer {
  /** The kind of answer, such as FETCH. */
  name: string
  /** All of it up to the first announced piece. */
  line: string
  /** Its values. Only read when wanted, because some answers are sentences. */
  tokens(): Token[]
}

/** Texts that do not fit on a line are sent on their own. */
type Command = (string | { long: string })[]

type Run = ((...command: Command) => Promise<Answer[]>) & {
  greeting(): Promise<void>
}

/** Sends one command after the other and collects what the server says to each. */
function talkOver(wire: Wire): Run {
  const lines = new Lines(wire)
  let count = 0
  let last: Promise<unknown> = Promise.resolve()

  async function ask(command: Command): Promise<Answer[]> {
    const tag = `a${++count}`
    const answers: Answer[] = []
    lines.begin()
    /** Reads until the server is done or waits for more. */
    const listen = async (isWaiting: boolean) => {
      for (;;) {
        const pieces = await lines.next()
        const line = String(pieces[0])
        if (line.startsWith('+') && isWaiting) return
        if (line.startsWith(`${tag} `)) {
          const [, state = '', ...text] = line.split(' ', 500)
          if (state.toUpperCase() !== 'OK') throw new Refusal(text.join(' ').slice(0, 2000))
          return
        }
        if (/^\* BYE\b/i.test(line) && command[0] !== 'LOGOUT') throw new UserError(ended)
        answers.push(answerOf(line, pieces))
      }
    }
    let text = `${tag} `
    for (const part of command) {
      if (typeof part === 'string') {
        text += part
        continue
      }
      await wire.send(`${text}{${new TextEncoder().encode(part.long).length}}\r\n`)
      await listen(true)
      text = part.long
    }
    await wire.send(`${text}\r\n`)
    await listen(false)
    return answers
  }

  const run = (...command: Command) => {
    const mine = last.catch(() => {}).then(() => ask(command))
    last = mine
    return mine
  }
  return Object.assign(run, {
    async greeting() {
      const [line] = await lines.next()
      if (!/^\* OK\b/i.test(String(line)))
        throw new UserError('This server does not speak the language of mail servers.')
    },
  })
}

function answerOf(line: string, pieces: Piece[]): Answer {
  const [, name = '', other = ''] = /^\* (\S+)(?: (\S+))?/.exec(line) ?? []
  const isCounted = /^\d+$/.test(name)
  return {
    name: (isCounted ? other : name).toUpperCase(),
    line,
    tokens: () => readTokens(pieces).slice(isCounted ? 3 : 2),
  }
}

async function signIn(run: Run, user: string, password: string): Promise<void> {
  const [answer] = (await run('CAPABILITY')).filter(({ name }) => name === 'CAPABILITY')
  const abilities = answer?.line.toUpperCase().split(' ') ?? []
  if (abilities.includes('LOGINDISABLED')) throw noPassword
  try {
    await run('LOGIN ', quoted(user), ' ', quoted(password))
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    throw explain(error.message, password)
  }
}

const noPassword = new UserError(
  'This mail server does not let programs in with a password. Flugpost cannot read this mailbox yet.',
)

function explain(answer: string, password: string): UserError {
  // Google and Microsoft name the way in that is left.
  if (/application-specific|app.?(specific )?password/i.test(answer))
    return new UserError(
      'This mailbox needs a password that is made only for Flugpost. Create an app password in the settings of your mail account and enter it here.',
    )
  if (/basic ?auth|oauth|xoauth2|authenticat\w+ (method|mechanism)/i.test(answer)) return noPassword
  // Some servers repeat what they were told, in the form in which it went over the wire.
  const forms = [lettersOf(new TextEncoder().encode(password)), password]
  const secrets = forms.flatMap((form) => [form.replace(/["\\]/g, '\\$&'), form])
  const words = inLine(
    secrets.reduce(
      (text, secret) => text.replaceAll(secret, '…'),
      answer.replace(/^\[[^\]]*\]\s*/, ''),
    ),
  )
    .replace(/\.$/, '')
    .slice(0, 160)
  return new UserError(
    `The mail server did not let Flugpost in. Check the address and the password.${words ? ` It said: “${words}”.` : ''}`,
  )
}

/** Any of these texts, such as: OR FROM "a" OR FROM "b" FROM "c" */
const anyOf = (field: string, texts: string[]) =>
  texts.flatMap((text, index) => [
    `${index < texts.length - 1 ? 'OR ' : ''}${field} `,
    quoted(text),
    ' ',
  ])

/** Some servers end the list with a space. No email has the number 0. */
const numbersIn = (answers: Answer[]): number[] =>
  answers.flatMap(({ name, line }) =>
    name === 'SEARCH'
      ? line
          .split(' ')
          .slice(2)
          .map(Number)
          .filter((uid) => Number.isInteger(uid) && uid > 0)
      : [],
  )

/** When a server refuses so many, the emails are not the reason. */
const mostRefused = 50

/**
 * A server that cannot hand out one email refuses all that were asked for with it. So the others are asked for again in
 * halves, until only those are missing that it also refuses alone.
 */
async function fetchAll(
  fetch: (command: string) => Promise<Answer[]>,
  refused: Mailbox['refused'],
  uids: number[],
  wanted: string,
): Promise<Answer[]> {
  if (uids.length === 0) return []
  try {
    return await fetch(`UID FETCH ${rangesOf(uids)} ${wanted}`)
  } catch (error) {
    if (!(error instanceof Refusal) || refused.size >= mostRefused) throw error
    const half = Math.ceil(uids.length / 2)
    if (half === uids.length) {
      refused.set(uids[0] as number, error)
      return []
    }
    return [
      ...(await fetchAll(fetch, refused, uids.slice(0, half), wanted)),
      ...(await fetchAll(fetch, refused, uids.slice(half), wanted)),
    ]
  }
}

/** 3,4,5,9 becomes 3:5,9. Servers limit how long a command may be. */
export function rangesOf(uids: number[]): string {
  const ranges: [number, number][] = []
  for (const uid of uids.toSorted((a, b) => a - b)) {
    const last = ranges.at(-1)
    if (last && uid <= last[1] + 1) last[1] = uid
    else ranges.push([uid, uid])
  }
  return ranges.map(([from, to]) => (from === to ? `${from}` : `${from}:${to}`)).join(',')
}

/** What the server says about each email, by the names of the facts. */
const factsIn = (answers: Answer[]): Map<string, Token>[] =>
  answers.flatMap(({ name, tokens }) => {
    const [list] = name === 'FETCH' ? valuesOf(tokens) : []
    if (!Array.isArray(list)) return []
    const facts = new Map<string, Token>()
    for (let at = 0; at + 1 < list.length; at += 2)
      facts.set(String(list[at]).toUpperCase(), list[at + 1] as Token)
    // The server may also tell in between what someone else does in the mailbox.
    return Number(facts.get('UID')) > 0 ? [facts] : []
  })

/** An email that is built in a strange way must not keep all others away. */
function valuesOf(tokens: Answer['tokens']): Token[] {
  try {
    return tokens()
  } catch {
    return []
  }
}

const headsIn = (answers: Answer[]): Head[] =>
  factsIn(answers).flatMap((facts) => {
    const envelope = facts.get('ENVELOPE')
    const uid = Number(facts.get('UID'))
    if (!Array.isArray(envelope) || !uid) return []
    const [date, subject, from, sender, , , , , , messageId] = envelope
    const [first] = [from, sender].flatMap((list) => (Array.isArray(list) ? [list[0]] : []))
    const [name, , mailbox, host] = Array.isArray(first) ? first : []
    const address = inLine([readHeader(mailbox), readHeader(host)].filter(Boolean).join('@'))
    const came = readHeader(facts.get('INTERNALDATE')).trim()
    const sent = inLine(readHeader(date))
    const title = inLine(readHeader(subject)).slice(0, 1000)
    // Some programs give all of their emails the same id, and some give none.
    const id = inLine(readHeader(messageId)) || inLine(readHeader(facts.get('RFC822.SIZE')))
    const arrivedAt = Date.parse(came.replace(/^(\d+)-(\w+)-(\d+)/, '$1 $2 $3'))
    return [
      {
        uid,
        sign: [address.toLowerCase(), id, sent || came, title].join('\n'),
        subject: title,
        from: { name: beginning(inLine(readHeader(name)), 200), address: address.toLowerCase() },
        ...timesOf(arrivedAt, Date.parse(sent.replace(/\([^()]*\)\s*$/, ''))),
      },
    ]
  })

const longAgo = Date.UTC(1995, 0)

/**
 * When a mailbox moved to another server, all of its emails came there on the same day, so the time of the sender is the
 * better one. But a sender can write any date. One after the arrival or before there were such emails is a mistake.
 */
function timesOf(came: number, sent: number): Pick<Head, 'sentAt' | 'arrivedAt'> {
  if (Number.isNaN(came)) return { sentAt: sent || 0, arrivedAt: sent || 0 }
  return { sentAt: sent > longAgo && sent < came ? sent : came, arrivedAt: came }
}
