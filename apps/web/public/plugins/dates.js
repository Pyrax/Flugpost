const { html } = flugpost
const months = {
  ...{ january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8 },
  ...{ september: 9, october: 10, november: 11, december: 12 },
  ...{
    jan: 1,
    feb: 2,
    mar: 3,
    apr: 4,
    jun: 6,
    jul: 7,
    aug: 8,
    sep: 9,
    sept: 9,
    oct: 10,
    nov: 11,
    dec: 12,
  },
  ...{ januar: 1, februar: 2, märz: 3, mai: 5, juni: 6, juli: 7, oktober: 10, dezember: 12 },
}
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
        <div><strong>${new Date(time).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}</strong>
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
