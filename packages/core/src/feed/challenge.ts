import type { HttpResponse } from '../http.ts'

/** Why a feed did not load when a check for robots came instead. */
export const noRobots = 'The website checks that visitors are human and does not let Flugpost in.'

/** Set by Cloudflare, SiteGround and AWS. */
const names = ['cf-mitigated', 'sg-captcha', 'x-amzn-waf-action']
const titles =
  /just a moment|one moment, please|checking your browser|pardon our interruption|(client|robot) challenge|security checkpoint|human verification|ddos-guard|\b(are you|you are) (not )?(an? )?(human|robot|bot)\b/i

/**
 * Whether a website sent a page that keeps robots out, often with the status of a good answer. Ask this only when what
 * came could not be read as a feed, because other pages can have such a title too.
 */
export function isChallenge({ headers, text }: Pick<HttpResponse, 'headers' | 'text'>): boolean {
  if (names.some((name) => /challenge|captcha/i.test(headers.get(name) ?? ''))) return true
  // A broken feed is still one.
  if (!/^\s*<(!doctype html|html)\b/i.test(text)) return false
  const title = /<title\b[^<>]*>([^<]*)/i.exec(text)?.[1]
  // Imperva adds its script to every page, but only its own have no title.
  if (title === undefined) return text.includes('/_Incapsula_Resource?')
  // Anubis translates its title.
  return text.includes('id="anubis_') || titles.test(title.slice(0, 200))
}
