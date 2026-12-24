const { html } = flugpost
const day = 86_400_000
const { feeds } = await flugpost.call('feeds.list')
const names = new Map(feeds.map(({ id, title }) => [id, title]))
const iso = (time) => new Date(time).toLocaleDateString('sv')
const link = ({ title, url }) => (url ? `[${title.replace(/([[\]])/g, '\\$1')}](${url})` : title)

async function show(days) {
  const since = Date.now() - days * day
  const { articles } = await flugpost.articles({ savedSince: since })
  // Lists come without the text of a note.
  const saved = await flugpost.all(articles, (article) =>
    article.note ? flugpost.call('articles.get', { id: article.id }) : article,
  )
  const byFeed = Map.groupBy(
    saved,
    (article) => names.get(article.feedId) ?? article.feedTitle ?? 'Other feeds',
  )
  const text = [
    `# Reading, ${iso(since)} to ${iso(Date.now())}`,
    ...[...byFeed].map(([name, list]) =>
      [
        `## ${name}`,
        ...list.map((article) =>
          [
            `- ${link(article)}`,
            article.excerpt && `  ${article.excerpt}`,
            ...(article.noteText ?? '')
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
    <div class="muted">${saved.length === 1 ? '1 article' : `${saved.length} articles`} with a bookmark or a note</div>
    <nav>${[7, 14, 31].map(
      (option) =>
        html`<button data-days="${option}" aria-pressed="${option === days}">${option} days</button>`,
    )}</nav>
    ${
      saved.length > 0
        ? html`<nav><button data-do="copy">Copy</button><button data-do="save">Save as a file</button></nav><pre>${text}</pre>`
        : html`<p>Bookmark articles or write notes while you read, and they are collected here.</p>`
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
