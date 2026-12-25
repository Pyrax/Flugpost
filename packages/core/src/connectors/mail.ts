import { escapeHtml } from '../content/text.ts'
import { asHtml } from './formats.ts'
import { paragraphs } from './texts.ts'
import type { OutgoingItem } from './types.ts'

/** Mail programs ignore most styles, so this stays plain: one column, large text, links that say where they lead. */
export function mailOf(item: OutgoingItem, home?: string) {
  const { title, url, text, note, markdown, kind, outlet, delivery } = item
  const isLong = kind === 'summary' || kind === 'article'
  const body = isLong && markdown ? asHtml(markdown) : ''
  const parts = [
    note && `<blockquote>${escapeHtml(note).replace(/\n/g, '<br>')}</blockquote>`,
    body || `<p>${escapeHtml(text).replace(/\n/g, '<br>')}</p>`,
    url &&
      `<p><a href="${escapeHtml(url)}">${outlet ? `Read it at ${escapeHtml(outlet)}` : 'Read the article'}</a></p>`,
    home && `<p style="color:#667"><a href="${escapeHtml(home)}">Open Flugpost</a></p>`,
  ]
  return {
    id: delivery,
    subject: title,
    text: paragraphs(note, isLong ? markdown : text, url, home && `Flugpost: ${home}`),
    html: `<div style="max-width:40em;font:17px/1.55 system-ui,sans-serif"><h1 style="font-size:1.4em">${escapeHtml(title)}</h1>${parts.filter(Boolean).join('')}</div>`,
  }
}
