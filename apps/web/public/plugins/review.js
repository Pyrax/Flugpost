const { html } = flugpost
const day = 86_400_000
const { feeds } = await flugpost.call('feeds.list')
const names = new Map(feeds.map(({ id, title }) => [id, title]))
const iso = (time) => new Date(time).toLocaleDateString('sv')
const link = ({ title, url }) => (url ? `[${title.replace(/([[\]])/g, '\\$1')}](${url})` : title)

async function show(days) {
  const since = Date.now() - days * day
  const { articles } = await flugpost.call('articles.list', { view: 'bookmarks', limit: 200 })
  // The list knows when an article was published, the article itself when it was saved.
  const full = await Promise.all(
    articles.slice(0, 80).map(({ id }) => flugpost.call('articles.get', { id })),
  )
  const saved = full.filter(({ bookmarkedAt }) => bookmarkedAt > since)
  const byFeed = Map.groupBy(saved, (article) => names.get(article.feedId) ?? article.feedTitle)
  const text = [
    `# Reading, ${iso(since)} to ${iso(Date.now())}`,
    ...[...byFeed].map(([name, list]) =>
      [
        `## ${name}`,
        ...list.map((article) =>
          [
            `- ${link(article)}`,
            article.excerpt && `  ${article.excerpt}`,
            ...article.noteText
              .trim()
              .split('\n')
              .map((line) => line && `  > ${line}`),
          ]
            .filter(Boolean)
            .join('\n'),
        ),
      ].join('\n\n'),
    ),
  ].join('\n\n')
  const main = flugpost.show(html`
    <style>
      pre { padding: 16px; overflow: auto; background: var(--raised); border-radius: 4px; font: 14px/1.6 ui-monospace, monospace; white-space: pre-wrap; }
    </style>
    <h1>Weekly review</h1>
    <div class="muted">${saved.length === 1 ? '1 bookmark' : `${saved.length} bookmarks`} with your notes</div>
    <nav>${[7, 14, 31].map(
      (option) =>
        html`<button data-days="${option}" aria-pressed="${option === days}">${option} days</button>`,
    )}</nav>
    ${
      saved.length > 0
        ? html`<nav><button data-do="copy">Copy</button><button data-do="save">Save as a file</button></nav><pre>${text}</pre>`
        : html`<p>Bookmark articles while you read, and they are collected here.</p>`
    }
  `)
  main.onclick = ({ target }) => {
    const button = target.closest('button')
    if (button?.dataset.days) void show(Number(button.dataset.days))
    if (button?.dataset.do === 'copy') flugpost.copy(text)
    if (button?.dataset.do === 'save') flugpost.save(`Reading ${iso(Date.now())}.md`, text)
  }
}

flugpost.on('page', () => show(7))
