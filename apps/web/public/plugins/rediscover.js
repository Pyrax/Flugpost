const { html } = flugpost
const day = 86_400_000
const { feeds } = await flugpost.call('feeds.list')
const names = new Map(feeds.map(({ id, title }) => [id, title]))
const age = (time) => {
  const days = Math.round((Date.now() - time) / day)
  return days < 14
    ? `${days} days ago`
    : days < 60
      ? `${Math.round(days / 7)} weeks ago`
      : `${Math.round(days / 30)} months ago`
}

/** Draws without repeating, until everything was shown once. */
const shuffle = (list) =>
  list
    .map((item) => [Math.random(), item])
    .sort((a, b) => a[0] - b[0])
    .map(([, item]) => item)

const [bookmarks, unread] = await Promise.all(
  ['bookmarks', 'unread'].map(async (view) => {
    const { articles } = await flugpost.articles({ view }, 2000)
    return shuffle(articles.filter(({ publishedAt }) => publishedAt < Date.now() - 3 * day))
  }),
)

let isFirst = true

function show() {
  const picks = [...bookmarks.splice(0, 2), ...unread.splice(0, 3)]
  const main = flugpost.show(html`
    <h1>Rediscover</h1>
    <div class="muted">From your bookmarks, and from what you never opened</div>
    ${picks.map(
      ({ id, title, excerpt, feedId, publishedAt }) => html`<div class="row">
        <div>
          <a data-article="${id}"><strong>${title}</strong></a>
          <div>${excerpt.slice(0, 180)}</div>
          <div class="muted">${names.get(feedId)}, ${age(publishedAt)}</div>
        </div>
      </div>`,
    )}
    ${
      picks.length > 0
        ? html`<nav><button>Draw again</button></nav>`
        : html`<p style="margin-top: 20px">${
            isFirst
              ? 'Nothing here yet. Bookmarks and unread articles appear once they are older than three days.'
              : 'That was everything older than three days. Come back in a while.'
          }</p>`
    }
  `)
  isFirst = false
  main.onclick = ({ target }) => {
    if (target.closest('nav button')) show()
  }
}

flugpost.on('page', show)
