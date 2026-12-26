import { UserError } from '../context.ts'
import type { HttpResponse } from '../http.ts'
import { isWebPage } from '../online.ts'

/** Why nothing came where a website sent a check for robots instead. */
export const noRobots = (website = 'The website') =>
  `${website} checks that visitors are human and does not let Flugpost in.`

/** Nothing was found at a website that keeps robots out. In a hotel, the check may also be the one of the network. */
export class KeptOutError extends UserError {
  constructor(host: string) {
    super(noRobots(host))
  }
}

type Page = Pick<HttpResponse, 'ok' | 'headers' | 'text'>

/** Set by Cloudflare, SiteGround and AWS. */
const names = ['cf-mitigated', 'sg-captcha', 'x-amzn-waf-action']
/** How the titles of others begin. The name of a website comes last in most titles, and may sound like one of these. */
const titles =
  /^(just a moment|one moment, please|checking your browser|pardon our interruption|(client|robot) challenge|(vercel )?security checkpoint|human verification|ddos-guard|are you (a )?(human|robot)|(verify|verifying|confirm|let's confirm)( that)? you are (a )?human)/i

const titleOf = (text: string) => /<title\b[^<>]*>([^<]*)/i.exec(text)?.[1]

/** Whether a page is a check for robots beyond doubt, whatever its title is. */
export function hasMark({ ok, headers, text }: Page): boolean {
  if (names.some((name) => /challenge|captcha/i.test(headers.get(name) ?? ''))) return true
  if (!isWebPage(text)) return false
  // Anubis translates its title. A text about it has another character in the place of the first one.
  if (text.includes('<script id="anubis_')) return true
  // Imperva adds its script to every page, but only its own have no title. With an error, the website behind it is down.
  return ok && text.includes('/_Incapsula_Resource?') && titleOf(text) === undefined
}

/** What the title of a page begins with when it sounds like a check for robots, and as `input` all of that title. */
export const checkIn = ({ text }: Page) =>
  isWebPage(text) ? titles.exec(titleOf(text)?.trim() ?? '') : null

/**
 * Whether a website sent a page that keeps robots out, often with the status of a good answer. Ask this only when what
 * came is not what was wanted, because other pages can have such a title too.
 */
export const isChallenge = (page: Page): boolean => hasMark(page) || checkIn(page) !== null
