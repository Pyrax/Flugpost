import type { Http } from '../http.ts'

export interface MailServer {
  host: string
  port: number
}

/** What a person has to know about the company behind their address before they can connect it. */
export interface Provider {
  name: string
  server?: string
  /** app: only takes a password that was made for one program. switch: other programs are off at first. */
  needs?: 'app' | 'switch'
  /** Where that is done. */
  help?: string
  /** It lets no program in with a password. */
  isClosed?: boolean
  /** A program for computers that stands in for its server. */
  bridge?: string
  /** The server knows people by the part before the @. */
  isShort?: boolean
}

const providers: [Provider, ...string[]][] = [
  [
    {
      name: 'Google',
      server: 'imap.gmail.com',
      needs: 'app',
      help: 'https://myaccount.google.com/apppasswords',
    },
    'gmail.com',
    'googlemail.com',
  ],
  [
    {
      name: 'Apple',
      server: 'imap.mail.me.com',
      needs: 'app',
      help: 'https://support.apple.com/102654',
      isShort: true,
    },
    ...['icloud.com', 'me.com', 'mac.com'],
  ],
  [
    {
      name: 'Yahoo',
      server: 'imap.mail.yahoo.com',
      needs: 'app',
      help: 'https://login.yahoo.com/account/security',
    },
    ...['yahoo.*', 'ymail.com', 'rocketmail.com', 'myyahoo.com'],
  ],
  [
    {
      name: 'AOL',
      server: 'imap.aol.com',
      needs: 'app',
      help: 'https://login.aol.com/account/security',
    },
    'aol.*',
  ],
  [
    {
      name: 'Fastmail',
      server: 'imap.fastmail.com',
      needs: 'app',
      help: 'https://app.fastmail.com/settings/security/apps',
    },
    ...['fastmail.com', 'fastmail.fm'],
  ],
  [
    { name: 'GMX', server: 'imap.gmx.net', needs: 'switch' },
    ...['gmx.de', 'gmx.net', 'gmx.at', 'gmx.ch'],
  ],
  [
    { name: 'GMX', server: 'imap.gmx.com', needs: 'switch' },
    ...['gmx.com', 'gmx.us', 'gmx.co.uk', 'gmx.fr', 'gmx.es'],
  ],
  [{ name: 'mail.com', server: 'imap.mail.com', needs: 'switch' }, 'mail.com'],
  [{ name: 'WEB.DE', server: 'imap.web.de', needs: 'switch' }, 'web.de'],
  [
    { name: 'Telekom', server: 'secureimap.t-online.de', needs: 'app' },
    ...['t-online.de', 'magenta.de'],
  ],
  [{ name: 'freenet', server: 'mx.freenet.de' }, 'freenet.de'],
  [
    { name: 'Posteo', server: 'posteo.de' },
    ...['posteo.de', 'posteo.net', 'posteo.org', 'posteo.eu'],
  ],
  [{ name: 'mailbox.org', server: 'imap.mailbox.org' }, 'mailbox.org'],
  [
    {
      name: 'Microsoft',
      isClosed: true,
    },
    ...['outlook.*', 'hotmail.*', 'live.*', 'msn.com'],
  ],
  [
    { name: 'Proton', isClosed: true, bridge: 'Proton Mail Bridge' },
    ...['proton.me', 'protonmail.com', 'protonmail.ch', 'pm.me'],
  ],
  [
    { name: 'Tuta', isClosed: true },
    ...['tuta.com', 'tutanota.com', 'tutanota.de', 'tutamail.com', 'tuta.io', 'keemail.me'],
  ],
]

const domains = new Map(
  providers.flatMap(([provider, ...names]) => names.map((name) => [name, provider])),
)

export const domainOf = (address: string) => address.split('@').at(-1)?.trim().toLowerCase() ?? ''

/** The company behind an address, as far as Flugpost knows it. */
export function providerOf(address: string): Provider | undefined {
  const domain = domainOf(address)
  return domains.get(domain) ?? domains.get(domain.replace(/\..+$/, '.*'))
}

/**
 * Where a mailbox may be, the best guess first. Only the domain leaves the device. Most mail providers tell programs
 * their server at a fixed address, and Thunderbird keeps a list of the others.
 */
export async function serversOf(http: Http, domain: string): Promise<MailServer[]> {
  const lists = await Promise.all(
    [
      `https://autoconfig.${domain}/mail/config-v1.1.xml`,
      `https://autoconfig.thunderbird.net/v1.1/${domain}`,
    ].map((url) =>
      http(url, { timeout: 6000, maxBytes: 50_000 }).then(
        ({ ok, text }) => (ok ? serversIn(text, domain) : []),
        () => [],
      ),
    ),
  )
  const guesses = [`imap.${domain}`, `mail.${domain}`, domain].map((host) => ({ host, port: 993 }))
  return [...lists.flat(), ...guesses].filter(
    ({ host }, index, all) => all.findIndex((other) => other.host === host) === index,
  )
}

/** Only servers that encrypt from the first byte count. */
export function serversIn(xml: string, domain: string): MailServer[] {
  // Anyone can own a domain, so none of this may take long for a file that was made to do so.
  const servers = xml.split(/<incomingServer(?=\s)/i).slice(1, 20)
  return servers.flatMap((server) => {
    if (!/^[^<>]{0,300}type="imap"/i.test(server)) return []
    const get = (name: string) =>
      new RegExp(`<${name}>\\s{0,99}([^<\\s]{1,300})\\s{0,99}</${name}>`, 'i').exec(server)?.[1] ??
      ''
    const host = get('hostname').replaceAll('%EMAILDOMAIN%', domain).toLowerCase()
    return get('socketType').toUpperCase() === 'SSL' && /^[a-z0-9.-]+$/.test(host)
      ? [{ host, port: Number(get('port')) || 993 }]
      : []
  })
}
