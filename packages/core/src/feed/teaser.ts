import type { Node } from '../content/nodes.ts'
import { beginning, excerpt, toText } from '../content/text.ts'

/** What programs write around a text. In a list, it would stand where the first words of the article belong. */
const added = [
  // Reddit, and Hacker News through hnrss.org
  /^submitted by \/?u\/\S+(?: to \/?r\/\S+)?/,
  /^\[link\] \[comments\]$/,
  /^(?:Article URL|Comments URL|Points|# Comments): \S+$/,
  // WordPress and Medium
  /^The post .+ (?:appeared first|first appeared) on .+$/,
  /^.+ was originally published in .+ on Medium\b.*$/,
  /^arXiv:\S+ Announce Type: \S+ Abstract: /,
  /^(?:© \d{4}|Learn more about your ad choices|Hosted on Acast)\b.{0,90}$/,
  /^(?:Get our|Sign up (?:for|to)|Subscribe (?:for|to)) .{0,60}\b(?:newsletter|email)\b.{0,60}$/,
  /(?:^|(?<=[.!?…»”")\]]) *)\[?(?:Continue reading|Read (?:more|(?:the )?(?:full|whole) (?:article|story|post))|Weiterlesen|Mehr lesen|Lire la suite|Leer más)\b.{0,90}$/,
]
const all = new RegExp(added.map(({ source }) => source).join('|'), 'gimu')

/** On one line, the short text that the Guardian writes above an article would run into its first sentence. */
export const inSentences = (text: string) => text.replace(/(?<=[\p{L}\p{N}])\n+(?=\p{Lu})/gu, '. ')

/** Looks only at the beginning, because a text made for it could keep these patterns busy for minutes. */
const clean = (nodes: Node[]) => {
  const start = beginning(toText(nodes), 5000).replace(/ {2,}/g, ' ')
  return excerpt(inSentences(start.replace(all, '').trim())).replace(/ ?\[(?:…|\.\.\.)\]$/, '…')
}

const aside = new Set<string>(['h2', 'h3', 'h4', 'pre', 'figure', 'table'])

/** The first sentences of an article, for lists. Headings, code, tables and what is below a photo tell little on their own. */
export const teaserFrom = (nodes: Node[]): string =>
  clean(nodes.filter((node) => typeof node === 'string' || !aside.has(node.tag))) || clean(nodes)
