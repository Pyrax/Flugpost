const { html, settings } = flugpost
const { feeds } = await flugpost.call('feeds.list')
const known = new Map(feeds.map((feed) => [feed.id, feed]))
/** Feeds that bring nothing but versions. Everywhere else, the headline has to say that something came out. */
const isList = ({ url = '' } = {}) =>
  /github\.com\/.+\/(releases|tags)\.atom|gitlab|codeberg|pypi\.org|npm|crates\.io|packagist|nuget|rubygems|newreleases|endoflife/i.test(
    url,
  )
const version =
  /(?:^|[^\w.])v?(\d+)\.(\d+)(?:\.(\d+))?(?:[.-]?(a|b|rc|alpha|beta|dev|preview|canary|nightly|next)[\w.-]*)?/i

function read(article) {
  const feed = known.get(article.feedId)
  const match = version.exec(article.title)
  if (!match) return
  if (
    !isList(feed) &&
    !/releas|availab|is out|update|version|veröffentlich|erschienen/i.test(article.title)
  )
    return
  const [text, , minor, patch = '0', draft] = match
  return {
    ...article,
    feed: feed?.title,
    // Everything after the first dot is zero: this may break something.
    isBig: Number(minor) === 0 && Number(patch) === 0 && !draft,
    isDraft: Boolean(draft),
    isFix: /security|CVE-\d|vulnerab|sicherheit/i.test(`${article.title} ${article.excerpt}`),
    number: text.replace(/^[^\dv]+/, ''),
  }
}

flugpost.on('page', async () => {
  const { articles, isCut } = await flugpost.articles({ since: Date.now() - 60 * 86_400_000 }, 3000)
  const list = articles.map(read).filter((entry) => entry && (settings.drafts || !entry.isDraft))
  const row = ({ id, title, feed, publishedAt, isBig, isFix }) => html`<div class="row">
    <div>
      <a data-article="${id}"><strong>${title}</strong></a>
      ${isFix && html`<strong class="fix">Security</strong>`}
      ${isBig && html`<strong class="big">Major version</strong>`}
      <div class="muted">${feed}</div>
    </div>
    <span class="muted">${new Date(publishedAt).toLocaleDateString(flugpost.locale, { day: 'numeric', month: 'short' })}</span>
  </div>`
  flugpost.show(html`
    <style>
      .fix, .big { margin-inline-start: 6px; padding: 1px 7px; border-radius: 3px; font-size: 14px; background: var(--raised); }
      .fix { background: var(--alert-fill); color: var(--on-alert-fill); }
    </style>
    <h1>Releases</h1>
    <div class="muted">New versions ${isCut ? `in the newest ${articles.length} articles` : 'of the last 60 days'}</div>
    ${list.map(row)}
    ${
      list.length === 0 &&
      html`<p style="margin-top: 20px">Follow projects to see their versions here: in Feeds under Discover, choose GitHub and type a name such as nodejs/node.</p>`
    }
  `)
})
