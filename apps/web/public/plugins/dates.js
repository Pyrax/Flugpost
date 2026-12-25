const { html } = flugpost

/** The number of each month by its names, in English and German. */
const months = Object.fromEntries(
  `january jan januar, february feb februar, march mar märz, april apr, may mai, june jun juni, july jul juli,
  august aug, september sep sept, october oct oktober, november nov, december dec dezember`
    .split(',')
    .flatMap((names, index) => names.match(/\S+/g).map((name) => [name, index + 1])),
)
const month = Object.keys(months)
  .sort((a, b) => b.length - a.length)
  .join('|')
const patterns = [
  // 12 January 2027, 12th of January, 12. Januar
  [
    new RegExp(
      `\\b(\\d{1,2})(?:st|nd|rd|th|\\.)?\\s+(?:of\\s+)?(${month})\\b\\.?,?(?:\\s+(\\d{4}))?`,
      'gi',
    ),
    [1, 2, 3],
  ],
  // January 12, 2027
  [
    new RegExp(
      `\\b(${month})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*(?:%|percent|million))(?:,?\\s+(\\d{4}))?`,
      'gi',
    ),
    [2, 1, 3],
  ],
  // 2027-01-12
  [/\b(20\d{2})-(\d{2})-(\d{2})\b/g, [3, 2, 1]],
  // 12.01.2027
  [/\b(\d{1,2})\.(\d{1,2})\.(20\d{2})\b/g, [1, 2, 3]],
]

function find({ text, publishedAt }) {
  const written = new Date(publishedAt)
  const today = new Date().setHours(0, 0, 0, 0)
  const found = new Map()
  for (const [pattern, [dayAt, monthAt, yearAt]] of patterns)
    for (const match of text.matchAll(pattern)) {
      // "12 may have died" and "they march 10 kilometres" are no dates.
      if (/^(may|mar|march)$/.test(match[monthAt]) && !match[yearAt]) continue
      const day = Number(match[dayAt])
      const index = Number(months[match[monthAt].toLowerCase()] ?? match[monthAt]) - 1
      const year = Number(match[yearAt] ?? written.getFullYear())
      const date = new Date(year, index, day)
      // Without a year, a date in the past means the next one: "on 12 January", written in December.
      if (!match[yearAt] && date < written.getTime() - 60 * 86_400_000) date.setFullYear(year + 1)
      if (date.getDate() !== day || date < today || date > today + 730 * 86_400_000) continue
      const start = Math.max(0, text.lastIndexOf('.', match.index - 2) + 1, match.index - 110)
      const end = text.slice(match.index + match[0].length).search(/[.!?](\s|$)|\n/)
      const stop = match.index + match[0].length + (end < 0 ? 110 : Math.min(end + 1, 110))
      const time = date.getTime()
      if (!found.has(time)) found.set(time, text.slice(start, stop).replace(/\s+/g, ' ').trim())
    }
  return [...found].sort((a, b) => a[0] - b[0]).slice(0, 8)
}

const compact = (date) =>
  `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
const clean = (text) => text.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n')
/** Lines in a calendar file may have 75 bytes. A letter has up to four of them. */
const fold = (line) => line.match(/.{1,18}/gsu).join('\r\n ')

const calendar = (article, time, words) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Flugpost//Dates//EN',
    'BEGIN:VEVENT',
    `UID:${article.id}-${time}@flugpost`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`,
    `DTSTART;VALUE=DATE:${compact(new Date(time))}`,
    `SUMMARY:${clean(article.title)}`,
    `DESCRIPTION:${clean(`${words}\n${article.url ?? ''}`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map((line) => (line ? fold(line) : line))
    .join('\r\n')

flugpost.on('articlePanel', ({ article }) => {
  const found = find(article)
  if (found.length === 0) return
  const main = flugpost.show(html`<style>
      .row:last-child { border-bottom: 0; }
      .row strong { white-space: nowrap; }
    </style>
    <h2>Dates in this article</h2>
    ${found.map(
      ([time, words], index) => html`<div class="row">
        <div><strong>${new Date(time).toLocaleDateString(flugpost.locale, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}</strong>
          <div class="muted">${words}</div></div>
        <button class="quiet" data-index="${index}">Save</button>
      </div>`,
    )}`)
  main.onclick = ({ target }) => {
    const button = target.closest('[data-index]')
    if (!button) return
    const [time, words] = found[button.dataset.index]
    flugpost.save(`${compact(new Date(time))}.ics`, calendar(article, time, words))
  }
})
