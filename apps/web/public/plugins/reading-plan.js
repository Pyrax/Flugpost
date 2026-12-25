const { html, settings } = flugpost
/** Many feeds send only the first lines. How long such an article is shows when it is opened. */
const isTeaser = ({ words }) => words < 120
const minutesOf = (article) =>
  isTeaser(article) ? 3 : Math.max(1, Math.round(article.words / (Number(settings.speed) || 220)))

/** Prefers feeds the person opens often, takes two articles of a feed at most, and never repeats a story. */
async function pick(minutes) {
  const [{ articles }, { feeds }] = await Promise.all([
    flugpost.articles({ view: 'unread' }, 600),
    flugpost.call('stats.reading', { days: 90 }),
  ])
  const interest = new Map(
    feeds.map(({ feedId, opened, received }) => [feedId, received ? opened / received : 0]),
  )
  const perFeed = new Map()
  const plan = []
  let left = minutes
  const ranked = articles
    .filter(({ id }) => !skipped.has(id))
    .map((article, index) => ({
      article,
      points:
        (interest.get(article.feedId) ?? 0) * 3 -
        index / articles.length -
        (isTeaser(article) ? 0.3 : 0) +
        article.others.length / 4,
    }))
    .sort((a, b) => b.points - a.points)
  for (const { article } of ranked) {
    const used = perFeed.get(article.feedId) ?? 0
    if (used === 2 || minutesOf(article) > left) continue
    perFeed.set(article.feedId, used + 1)
    left -= minutesOf(article)
    plan.push(article)
  }
  return plan
}

const { feeds } = await flugpost.call('feeds.list')
const names = new Map(feeds.map(({ id, title }) => [id, title]))
const skipped = new Set()

async function show(minutes) {
  const plan = await pick(minutes)
  const total = plan.reduce((sum, article) => sum + minutesOf(article), 0)
  const main = flugpost.show(html`
    <h1>Reading plan</h1>
    <div class="muted">${plan.length > 0 ? `${plan.length} ${plan.length === 1 ? 'article' : 'articles'}, about ${total} min` : 'How much time do you have?'}</div>
    <nav>${[5, 10, 20, 45].map(
      (option) =>
        html`<button data-minutes="${option}" aria-pressed="${option === minutes}">${option} minutes</button>`,
    )}</nav>
    ${plan.map(
      (article) => html`<div class="row">
        <div>
          <a data-article="${article.id}"><strong>${article.title}</strong></a>
          <div class="muted">${names.get(article.feedId)}</div>
        </div>
        <span class="muted">${isTeaser(article) ? 'Length unknown' : `${minutesOf(article)} min`}</span>
      </div>`,
    )}
    ${
      plan.length > 0
        ? html`<nav><button data-other>Show others</button></nav>`
        : html`<p>Nothing unread fits into this time.</p>`
    }
  `)
  main.onclick = ({ target }) => {
    const button = target.closest('button')
    if (!button) return
    if ('other' in button.dataset) for (const { id } of plan) skipped.add(id)
    const next = Number(button.dataset.minutes ?? minutes)
    // The page starts again when somebody comes back from an article of the plan.
    if (next !== minutes) void flugpost.keep(next)
    void show(next)
  }
}

flugpost.on('page', () => show(flugpost.kept ?? 10))
