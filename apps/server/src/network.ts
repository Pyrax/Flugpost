import { lookup } from 'node:dns/promises'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { connect as connectTls } from 'node:tls'
import { type Host, UserError } from '@flugpost/core'
import { Agent, buildConnector, fetch as send } from 'undici'

const blocked = new BlockList()
for (const [address, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  blocked.addSubnet(address, bits)
for (const [address, bits] of [
  ['::', 127],
  ['64:ff9b::', 96],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  blocked.addSubnet(address, bits, 'ipv6')

export function isPrivate(address: string): boolean {
  // An IPv4 address can be written as an IPv6 one, such as ::ffff:127.0.0.1.
  const inside = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1]
  if (inside) return isPrivate(inside)
  if (/^::ffff:/i.test(address)) return true
  return blocked.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')
}

const refuse = (host: string) =>
  new UserError(
    `This server does not open addresses on its own network. Its administrator can allow it with FLUGPOST_ALLOW_PRIVATE_NETWORK=${host}`,
  )

/**
 * People can type any address, so the server must not become a way into the network it runs in.
 * The check happens where each connection is made. Redirects cannot get around it, and a name cannot change its
 * address between the check and the connection.
 */
const lookUp: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { all: true, family: options.family as number | undefined }).then(
    (found) => {
      const [first] = found
      if (!first || found.some(({ address }) => isPrivate(address)))
        return callback(refuse(hostname), '', 4)
      if (options.all) callback(null, found as never)
      else callback(null, first.address, first.family)
    },
    (error) => callback(error, '', 4),
  )
}
const connect = buildConnector({ lookup: lookUp })
const connectAnywhere = buildConnector({})

const isAllowed = (allowed: string[], host: string, port: string | number) =>
  allowed.includes(host) || allowed.includes(`${host}:${port}`)

/** `allowed` holds the private hosts that are open to everyone, such as "ollama:11434" or "192.168.1.20". */
const guarded = (allowed: string[]) =>
  new Agent({
    connect(options, callback) {
      const host = options.hostname.replace(/^\[|\]$/g, '').toLowerCase()
      const port = options.port || (options.protocol === 'https:' ? '443' : '80')
      if (isAllowed(allowed, host, port)) connectAnywhere(options, callback)
      // Numbers are not looked up, so they are checked here.
      else if (isIP(host) && isPrivate(host)) callback(refuse(`${host}:${port}`), null)
      else
        connect(options, (...[error, socket]) =>
          error instanceof UserError
            ? callback(refuse(`${host}:${port}`), null)
            : callback(...([error, socket] as Parameters<typeof callback>)),
        )
    },
  })

/** True opens the whole private network. */
export function createFetch(allowPrivate: boolean | string[]) {
  const dispatcher = allowPrivate === true ? new Agent() : guarded(allowPrivate || [])
  return async (url: string, init: RequestInit = {}): Promise<Response> => {
    try {
      return (await send(url, {
        ...(init as object),
        dispatcher,
      })) as unknown as Response
    } catch (error) {
      if (error instanceof Error && error.cause instanceof UserError) throw error.cause
      throw error
    }
  }
}

/** Connections to mail servers, with the same limits. Whoever answers has to prove that it is this server. */
export const createMailDoor =
  (allowPrivate: boolean | string[]): NonNullable<Host['openMail']> =>
  ({ host, port }) =>
    new Promise((resolve, reject) => {
      const isOpen = allowPrivate === true || isAllowed(allowPrivate || [], host, port)
      if (!isOpen && isIP(host) && isPrivate(host)) return reject(refuse(`${host}:${port}`))
      const socket = connectTls({
        host,
        port,
        servername: isIP(host) ? undefined : host,
        ...(isOpen ? {} : { lookup: lookUp }),
      })
      // It can also break while nobody listens.
      socket.on('error', reject)
      // A server that answers the call and then says nothing would keep it open for ever.
      const patience = setTimeout(() => socket.destroy(new Error('No answer.')), 15_000)
      socket.once('close', () => clearTimeout(patience))
      const parts = socket[Symbol.asyncIterator]()
      socket.once('secureConnect', () => {
        clearTimeout(patience)
        resolve({
          send: (text) =>
            new Promise((sent, failed) => {
              socket.write(text, (error) => (error ? failed(error) : sent()))
            }),
          receive: async () => (await parts.next()).value ?? new Uint8Array(0),
          close: () => socket.destroy(),
        })
      })
    })
