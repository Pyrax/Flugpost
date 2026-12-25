import type { Host } from '../src/index.ts'

export interface Letter {
  from: string
  name?: string
  subject: string
  text?: string
  html?: string
  /** When it arrived. */
  at: number
  /** When the sender says it was sent. */
  sent?: number
  messageId?: string
  /** What the server says about its parts, instead of the truth. */
  structure?: string
  /** What lies at the other places in it, such as 2 or 1.2. */
  parts?: Record<string, string>
  /** What the server refuses to tell about it, such as ENVELOPE. */
  refuses?: string
  /** It hangs up instead of saying no. */
  hangsUp?: boolean
}

export const password = 'open sesame'

/**
 * A mail server in memory that holds these folders. It keeps every command, so that a test can tell that nobody changed
 * anything, and it knows only the few that read.
 */
export function fakePost(folders: Record<string, Letter[]>) {
  const commands: string[] = []
  const state = { password, connections: 0, isAway: false }
  const quote = (text: string) => `{${new TextEncoder().encode(text).length}}\r\n${text}`
  const date = (at: number) => {
    const [, day, month, year, time] = new Date(at).toUTCString().split(' ')
    return `"${day}-${month}-${year} ${time} +0000"`
  }
  const facts = (letter: Letter, uid: number, wanted: string) => {
    if (letter.refuses && wanted.includes(letter.refuses))
      throw new Error(letter.hangsUp ? 'BYE' : 'Some messages could not be fetched.')
    const [user, host] = letter.from.split('@')
    const name = letter.name ? quote(letter.name) : 'NIL'
    const text = letter.html ?? letter.text ?? ''
    const kind = letter.html === undefined ? 'PLAIN' : 'HTML'
    return [
      `UID ${uid}`,
      wanted.includes('ENVELOPE') &&
        `INTERNALDATE ${date(letter.at)} ENVELOPE (${letter.sent ? date(letter.sent) : 'NIL'} ${quote(letter.subject)} ((${name} NIL "${user}" "${host}")) NIL NIL NIL NIL NIL NIL "${letter.messageId ?? `<${letter.subject.length}.${letter.at}@${host}>`}")`,
      wanted.includes('BODYSTRUCTURE') &&
        `BODYSTRUCTURE ${
          letter.structure ??
          `("TEXT" "${kind}" ("CHARSET" "UTF-8") NIL NIL "8BIT" ${text.length} 1)`
        }`,
      wanted.includes('BODY.PEEK[1]') && `BODY[1]<0> ${quote(text)}`,
      ...Object.entries(letter.parts ?? {}).map(
        ([path, part]) =>
          wanted.includes(`BODY.PEEK[${path}]`) && `BODY[${path}]<0> ${quote(part)}`,
      ),
    ]
      .filter(Boolean)
      .join(' ')
  }

  const openMail: Host['openMail'] = async () => {
    state.connections++
    if (state.isAway) throw new Error('No connection')
    const waiting: ((bytes: Uint8Array) => void)[] = []
    const ready: Uint8Array[] = []
    const say = (text: string) => {
      const bytes = new TextEncoder().encode(text)
      const next = waiting.shift()
      if (next) next(bytes)
      else ready.push(bytes)
    }
    let here: Letter[] = []
    const answer = (command: string): string[] => {
      const [word = '', kind = ''] = command.split(' ')
      const [first, second] = [...command.matchAll(/"([^"]*)"/g)].map(([, text]) => text)
      if (word === 'LOGIN') {
        if (second !== state.password) throw new Error(`Invalid credentials: ${second}`)
        return []
      }
      if (word === 'CAPABILITY') return ['CAPABILITY IMAP4rev1 AUTH=PLAIN']
      if (word === 'LIST') return Object.keys(folders).map((name) => `LIST () "/" "${name}"`)
      if (word === 'EXAMINE') {
        const folder = folders[first ?? '']
        if (!folder) throw new Error('There is no such folder.')
        here = folder
        return [`${here.length} EXISTS`, 'OK [UIDVALIDITY 7] UIDs valid']
      }
      const from = Number(/(?:FETCH|UID) (\d+)/.exec(command)?.[1] ?? 1)
      const all = here.map((letter, index) => ({ letter, uid: index + 1 }))
      if (kind === 'SEARCH')
        return [
          `SEARCH ${all
            .filter(({ uid }) => uid >= from)
            .map(({ uid }) => uid)
            .join(' ')}`,
        ]
      if (word === 'FETCH')
        return all
          .filter(({ uid }) => uid >= from)
          .map(({ letter, uid }) => `${uid} FETCH (${facts(letter, uid, command)})`)
      if (kind === 'FETCH') {
        const isWanted = (uid: number) =>
          (command.split(' ')[2] ?? '').split(',').some((range) => {
            const [start = 0, end = start] = range.split(':').map(Number)
            return uid >= start && uid <= end
          })
        return all
          .filter(({ uid }) => isWanted(uid))
          .map(({ letter, uid }) => `${uid} FETCH (${facts(letter, uid, command)})`)
      }
      if (word === 'LOGOUT') return ['BYE']
      throw new Error(`Unknown command: ${word}`)
    }
    say('* OK Hello.\r\n')
    return {
      async send(text) {
        const [, tag, command = ''] = /^(\S+) (.*)\r\n$/s.exec(text) ?? []
        commands.push(command)
        try {
          const lines = answer(command).map((line) => `* ${line}\r\n`)
          say(`${lines.join('')}${tag} OK Done.\r\n`)
        } catch (error) {
          const { message } = error as Error
          say(message === 'BYE' ? '* BYE Try again later.\r\n' : `${tag} NO ${message}\r\n`)
        }
      },
      receive: () => {
        const bytes = ready.shift()
        return bytes ? Promise.resolve(bytes) : new Promise((resolve) => waiting.push(resolve))
      },
      close: () => {
        for (const next of waiting) next(new Uint8Array(0))
      },
    }
  }
  return { openMail, commands, state, folders }
}
