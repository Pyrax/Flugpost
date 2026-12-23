import { marked } from 'marked'
import type { Item } from './types.ts'

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign] ?? sign,
  )

/** Mail programs ignore most styles, so this stays plain: one column, large text, links that say where they lead. */
export function mailOf(item: Item, home?: string) {
  const { title, url, text, note, markdown, kind, outlet } = item
  const isLong = kind === 'summary' || kind === 'article'
  // The articles come from the web, so their Markdown must not bring HTML along.
  const body = isLong && markdown ? marked.parse(escapeHtml(markdown), { async: false }) : ''
  const parts = [
    note && `<blockquote>${escapeHtml(note).replace(/\n/g, '<br>')}</blockquote>`,
    body || `<p>${escapeHtml(text).replace(/\n/g, '<br>')}</p>`,
    url &&
      `<p><a href="${escapeHtml(url)}">${outlet ? `Read it at ${escapeHtml(outlet)}` : 'Read the article'}</a></p>`,
    home && `<p style="color:#667"><a href="${escapeHtml(home)}">Open Flugpost</a></p>`,
  ]
  return {
    subject: title,
    text: [note, isLong ? markdown : text, url, home && `Flugpost: ${home}`]
      .filter(Boolean)
      .join('\n\n'),
    html: `<div style="max-width:40em;font:17px/1.55 system-ui,sans-serif"><h1 style="font-size:1.4em">${escapeHtml(title)}</h1>${parts.filter(Boolean).join('')}</div>`,
  }
}
