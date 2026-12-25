const { html } = flugpost
const day = 86_400_000

flugpost.on('page', async () => {
  const { daily } = await flugpost.call('stats.reading', { days: 365 })
  // The answer counts days backwards from today.
  const read = new Map(daily.map(({ day, opened }) => [day, opened]))
  const most = Math.max(1, ...daily.map(({ opened }) => opened))
  const today = new Date()
  const weekday = (today.getDay() + 6) % 7
  // Weeks are columns and start on Monday. Today is the last square.
  const count = 52 * 7 + weekday + 1
  const cells = Array.from({ length: count }, (_, index) => count - 1 - index)
  const total = daily.reduce((sum, { opened }) => sum + opened, 0)
  const hours = Math.round(daily.reduce((sum, { seconds }) => sum + seconds, 0) / 360) / 10
  let row = 0
  let longest = 0
  for (let back = 0; back < 365; back++) {
    row = read.has(back) ? row + 1 : 0
    longest = Math.max(longest, row)
  }
  const months = cells
    .map((back, index) => ({
      date: new Date(Date.now() - back * day),
      column: Math.floor(index / 7) + 1,
    }))
    .filter(({ date }) => date.getDate() === 1)
  flugpost.show(html`
    <style>
      .scroll { overflow-x: auto; padding: 24px 0 8px; direction: rtl; }
      .year { display: grid; grid-auto-flow: column; grid-template-rows: 18px repeat(7, 12px); grid-auto-columns: 12px; gap: 3px; width: max-content; direction: ltr; }
      .year i { border-radius: 2px; background: color-mix(in srgb, var(--accent) var(--part), var(--raised)); }
      .year span { grid-row: 1; font-size: 13px; white-space: nowrap; color: var(--muted); }
      dl { display: flex; flex-wrap: wrap; gap: 24px 48px; margin: 28px 0; }
      dt { color: var(--muted); font-size: 14px; }
      dd { margin: 0; font-size: 28px; font-weight: 600; }
    </style>
    <h1>Reading calendar</h1>
    <div class="muted">Articles you opened in the last twelve months</div>
    <dl>
      <div><dt>Articles</dt><dd>${total.toLocaleString(flugpost.locale)}</dd></div>
      <div><dt>Hours of reading</dt><dd>${hours.toLocaleString(flugpost.locale)}</dd></div>
      <div><dt>Days in a row</dt><dd>${longest}</dd></div>
    </dl>
    <div class="scroll"><div class="year">
      ${months.map(({ date, column }) => html`<span style="grid-column: ${column}">${date.toLocaleDateString(flugpost.locale, { month: 'short' })}</span>`)}
      ${cells.map((back, index) => {
        const opened = read.get(back) ?? 0
        const part = opened === 0 ? 0 : 25 + Math.round((opened / most) * 75)
        const date = new Date(Date.now() - back * day).toLocaleDateString(flugpost.locale)
        return html`<i title="${date}: ${opened}" style="--part: ${part}%; grid-column: ${Math.floor(index / 7) + 1}; grid-row: ${(index % 7) + 2}"></i>`
      })}
    </div></div>
  `)
})
