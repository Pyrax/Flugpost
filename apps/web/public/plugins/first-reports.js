const { html } = flugpost
const { feeds } = await flugpost.call('feeds.list')
const names = new Map(feeds.map(({ id, title }) => [id, title]))
const later = (time) => {
  const minutes = Math.round(time / 60_000)
  return minutes < 1
    ? 'at the same time'
    : minutes < 60
      ? `${minutes} min later`
      : minutes < 2880
        ? `${Math.round(minutes / 60)} h later`
        : `${Math.round(minutes / 1440)} days later`
}

async function show(days) {
  const { articles } = await flugpost.articles({ since: Date.now() - days * 86_400_000 }, 3000)
  const stories = new Map()
  for (const article of articles) {
    const reports = new Map()
    // The first article of a feed counts. Later ones are updates.
    for (const report of [article, ...article.others].sort((a, b) => a.publishedAt - b.publishedAt))
      if (!reports.has(report.feedId)) reports.set(report.feedId, report)
    if (reports.size > 1) stories.set(article.storyId, [...reports.values()])
  }
  const outlets = new Map()
  for (const reports of stories.values())
    for (const [index, { feedId }] of reports.entries()) {
      const outlet = outlets.get(feedId) ?? { first: 0, all: 0 }
      outlet.all++
      if (index === 0) outlet.first++
      outlets.set(feedId, outlet)
    }
  const ranked = [...outlets].sort((a, b) => b[1].first - a[1].first || b[1].all - a[1].all)
  const main = flugpost.show(html`
    <style>
      table { width: 100%; border-collapse: collapse; margin-bottom: 28px; }
      th, td { padding: 8px 0; border-bottom: 1px solid var(--line); text-align: end; }
      th:first-child, td:first-child { text-align: start; }
      th { color: var(--muted); font-weight: 400; font-size: 14px; }
      ol { margin: 6px 0 0; padding: 0; list-style: none; }
      ol li { display: flex; gap: 12px; padding: 3px 0; }
      ol span { flex: 0 0 7.5em; }
      section { padding: 16px 0; border-bottom: 1px solid var(--line); }
    </style>
    <h1>Who was first</h1>
    <div class="muted">${
      stories.size > 0
        ? `${stories.size} ${stories.size === 1 ? 'story' : 'stories'} that more than one of your feeds reported`
        : 'No story was reported by more than one of your feeds in this time.'
    }</div>
    <nav>${[1, 7, 30].map(
      (option) => html`<button data-days="${option}" aria-pressed="${option === days}">
        ${option === 1 ? 'Today' : `${option} days`}
      </button>`,
    )}</nav>
    ${
      ranked.length > 0 &&
      html`<table>
        <tr><th>Feed</th><th>First</th><th>Shared stories</th></tr>
        ${ranked
          .slice(0, 10)
          .map(
            ([id, { first, all }]) =>
              html`<tr><td>${names.get(id)}</td><td>${first}</td><td>${all}</td></tr>`,
          )}
      </table>`
    }
    ${[...stories.values()].slice(0, 30).map(
      (reports) => html`<section>
        <strong>${reports[0].title}</strong>
        <ol>${reports.slice(0, 6).map(
          ({ id, feedId, publishedAt }, index) => html`<li>
            <span class="muted">${index === 0 ? new Date(publishedAt).toLocaleString(flugpost.locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : later(publishedAt - reports[0].publishedAt)}</span>
            <a data-article="${id}">${names.get(feedId)}</a>
          </li>`,
        )}</ol>
      </section>`,
    )}
  `)
  main.onclick = ({ target }) => {
    const button = target.closest('[data-days]')
    if (button) void show(Number(button.dataset.days))
  }
}

flugpost.on('page', () => show(7))
